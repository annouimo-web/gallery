import type { Snapshot } from "../../backup/model.ts";
import { canonical } from "../../backup/agents/files.ts";
import { array, entities, entityKeys, fields, homeShape, id, invalid, object, validateSnapshot } from "../../domain/agents/validation.ts";
import type { ChangePlan } from "../model.ts";

export type EntityKey = typeof entityKeys[number];
type Entity = Snapshot[EntityKey][number];
export interface EntityDelta {
    kind: EntityKey;
    id: string;
    before: Entity | null;
    after: Entity | null;
}
export interface Difference {
    entities: EntityDelta[];
    home: { before: string[]; after: string[] } | null;
    reinterpretedProgress: { id: string; value: number; oldUnit: string; newUnit: string }[];
}

export const stable = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
        ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))
        : item);
export const equal = (a: unknown, b: unknown) => stable(a) === stable(b);
export const commitHash = /^[a-f0-9]{40}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parsePlan(input: unknown): ChangePlan {
    const plan = object(input, "plan");
    const shape = {
        formatVersion: (v: unknown, p: string) => { if (v !== 1) invalid(p, "不支持的方案版本"); },
        baseCommit: (v: unknown, p: string) => { if (typeof v !== "string" || !commitHash.test(v)) invalid(p, "需要完整提交哈希"); },
        description: (v: unknown, p: string) => { if (typeof v !== "string" || !v.trim()) invalid(p, "需要方案说明"); },
    };
    fields(input, {
        ...shape,
        home: (v, p) => { fields(v, homeShape, p); },
        ...Object.fromEntries(entityKeys.map(key => [key, (v: unknown, p: string) => {
            const seen = new Set<string>();
            const mark = (identifier: string, path: string) => {
                if (seen.has(identifier)) invalid(path, "同一对象有重复或矛盾操作");
                seen.add(identifier);
            };
            fields(v, {
                create: (items, path) => array(items, path).forEach((item, i) => {
                    const at = `${path}[${i}]`;
                    const entity = fields(item, entities[key], at);
                    if (!uuid.test(entity.id as string)) invalid(at, "新增对象需要 UUID");
                    mark(entity.id as string, at);
                }),
                update: (items, path) => array(items, path).forEach((item, i) => {
                    const at = `${path}[${i}]`;
                    const update = fields(item, entities[key], at, true);
                    id(update.id, at);
                    if (Object.keys(update).length < 2) invalid(at, "缺少修改字段");
                    mark(update.id as string, at);
                }),
                delete: (items, path) => array(items, path).forEach((item, i) => {
                    const at = `${path}[${i}]`;
                    id(item, at);
                    mark(item as string, at);
                }),
            }, p, true);
        }])),
    }, "plan", true);
    for (const [key, validate] of Object.entries(shape)) validate(Object.hasOwn(plan, key) ? plan[key] : undefined, `plan.${key}`);
    return plan as unknown as ChangePlan;
}

export class PlanConflict extends Error {
    readonly conflicts: string[];
    constructor(conflicts: string[]) {
        super("修改方案有冲突");
        this.conflicts = conflicts;
    }
}

export function comparePlan(base: Snapshot, current: Snapshot, plan: ChangePlan) {
    const candidate = structuredClone(current);
    const conflicts: string[] = [];
    const difference: Difference = { entities: [], home: null, reinterpretedProgress: [] };

    for (const kind of entityKeys) {
        const operations = plan[kind];
        if (!operations) continue;
        const original = new Map(base[kind].map(item => [item.id, item]));
        const live = new Map<string, Entity>(current[kind].map(item => [item.id, item]));
        const next = new Map(live);
        const path = (id: string) => `${kind}/${id}`;
        for (const item of operations.create ?? []) {
            const existing = live.get(item.id);
            if (original.has(item.id) || (existing && !equal(existing, item))) conflicts.push(`${path(item.id)}：新增 ID 已存在`);
            else next.set(item.id, item);
        }
        for (const update of operations.update ?? []) {
            const before = original.get(update.id);
            const now = live.get(update.id);
            if (!before || !now) {
                conflicts.push(`${path(update.id)}：基础或当前对象不存在`);
                continue;
            }
            const merged = { ...now } as unknown as Record<string, unknown>;
            for (const [field, value] of Object.entries(update)) {
                if (field === "id") continue;
                const oldValue = before[field as keyof Entity];
                const liveValue = now[field as keyof Entity];
                if (equal(value, oldValue) || equal(value, liveValue)) continue;
                if (!equal(oldValue, liveValue)) conflicts.push(`${path(update.id)}.${field}：当前字段已修改`);
                else merged[field] = value;
            }
            next.set(update.id, merged as unknown as Entity);
        }
        for (const id of operations.delete ?? []) {
            const before = original.get(id);
            const now = live.get(id);
            if (!before || (now && !equal(before, now))) conflicts.push(`${path(id)}：基础对象不存在或当前对象已修改`);
            else next.delete(id);
        }
        for (const id of [...new Set([...live.keys(), ...next.keys()])].sort()) {
            const before = live.get(id) ?? null;
            const after = next.get(id) ?? null;
            if (!equal(before, after)) difference.entities.push({ kind, id, before, after });
        }
        Object.assign(candidate, { [kind]: [...next.values()] });
    }

    if (plan.home && !equal(base.home, plan.home) && !equal(current.home, plan.home)) {
        if (!equal(base.home, current.home)) conflicts.push("home：当前顺序已修改");
        else {
            difference.home = { before: current.home.workIds, after: plan.home.workIds };
            candidate.home = plan.home;
        }
    }

    if (conflicts.length) throw new PlanConflict(conflicts);
    const validated = canonical(validateSnapshot(candidate));
    // Review retained numbers when a unit change or an experience transfer changes their meaning.
    const oldUnits = progressUnits(current);
    const newUnits = progressUnits(validated);
    const oldRecords = new Map(current.progressRecords.map(r => [r.id, r]));
    for (const record of validated.progressRecords) {
        const previousRecord = oldRecords.get(record.id);
        const previousUnit = previousRecord ? oldUnits.get(previousRecord.experienceId) : undefined;
        const newUnit = newUnits.get(record.experienceId);
        if (previousRecord?.progress === record.progress && previousUnit && newUnit && previousUnit !== newUnit) {
            difference.reinterpretedProgress.push({ id: record.id, value: record.progress, oldUnit: previousUnit, newUnit });
        }
    }
    return { candidate: validated, difference };
}

function progressUnits(snapshot: Snapshot) {
    const units = new Map(snapshot.works.map(w => [w.id, w.progressScale?.unit]));
    return new Map(snapshot.experiences.map(e => [e.id, units.get(e.workId)]));
}
