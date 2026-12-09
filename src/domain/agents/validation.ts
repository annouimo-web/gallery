import { fromMarkdown } from "mdast-util-from-markdown";
import type { Snapshot } from "../../backup/model.ts";

type Validator = (value: unknown, path: string) => void;
export const invalid = (path: string, reason: string): never => { throw new Error(`${path}：${reason}`); };
export function object(value: unknown, path: string): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return invalid(path, "需要对象");
    if (![Object.prototype, null].includes(Object.getPrototypeOf(value))) return invalid(path, "需要普通对象");
    return value as Record<string, unknown>;
}
export function array(value: unknown, path: string): unknown[] {
    if (!Array.isArray(value)) return invalid(path, "需要数组");
    return value;
}
export function fields(value: unknown, shape: Record<string, Validator>, path: string, partial = false) {
    const input = object(value, path);
    for (const key of Object.keys(input)) {
        if (!Object.hasOwn(shape, key)) invalid(`${path}.${key}`, "未知字段");
    }
    for (const [key, validate] of Object.entries(shape)) {
        const field = `${path}.${key}`;
        if (Object.hasOwn(input, key)) validate(input[key], field);
        else if (!partial) invalid(field, "缺少字段");
    }
    return input;
}
const text: Validator = (v, p) => {
    if (typeof v !== "string" || !v.isWellFormed() || v.includes("\0")) invalid(p, "需要有效的 Unicode 文本");
};
const name: Validator = (v, p) => {
    text(v, p);
    if (!(v as string).trim()) invalid(p, "需要非空文本");
};
export const id: Validator = name;
const bool: Validator = (v, p) => { if (typeof v !== "boolean") invalid(p, "需要布尔值"); };
const nullable = (validator: Validator): Validator => (v, p) => { if (v !== null) validator(v, p); };
const date = nullable((v, p) => {
    if (typeof v !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return invalid(p, "需要含毫秒的 UTC ISO 8601 时间");
    const parsed = new Date(v);
    if (!Number.isFinite(+parsed) || parsed.toISOString() !== v) invalid(p, "日期无效");
});
const number: Validator = (v, p) => { if (typeof v !== "number" || !Number.isFinite(v) || v < 0) invalid(p, "需要有限非负数"); };
const scale = nullable((v, p) => {
    const { unit, total } = fields(v, { unit: name, total: nullable(number) }, p);
    if (total === 0 || (unit === "%" && total !== 100)) invalid(p, "计量总量无效");
});
export const entities = {
    workTypes: { id, name },
    works: { id, title: name, typeId: id, creator: nullable(text), releaseYear: nullable((v, p) => {
        if (!Number.isSafeInteger(v)) invalid(p, "需要整数年份");
    }), progressScale: scale },
    experiences: { id, workId: id, startedAt: date, completed: bool, completedAt: date },
    progressRecords: { id, experienceId: id, occurredAt: date, progress: number },
    collections: { id, name, content: text, archived: bool },
};
export const entityKeys = Object.keys(entities) as (keyof typeof entities)[];
export const homeShape = { workIds: (v: unknown, p: string) => array(v, p).forEach((item, i) => id(item, `${p}[${i}]`)) };

interface MarkdownNode {
    type: string;
    position?: { start: { offset?: number }; end: { offset?: number } };
    children?: MarkdownNode[];
}

export function workReferences(markdown: string): string[] {
    const ids: string[] = [];
    function visit(node: MarkdownNode) {
        if (node.type === "text" && node.position) {
            const source = markdown.slice(node.position.start.offset, node.position.end.offset);
            for (const match of source.matchAll(/(?<!\\)(?:\\\\)*\{\{work:([^{}\r\n]+)\}\}/g)) ids.push(match[1]);
        }
        for (const child of node.children ?? []) visit(child);
    }
    visit(fromMarkdown(markdown));
    return ids;
}

export function validateSnapshot(value: unknown): Snapshot {
    fields(value, {
        formatVersion: (v, p) => { if (v !== 1) invalid(p, "不支持的快照版本"); },
        ...Object.fromEntries(entityKeys.map(key => [key, (v: unknown, p: string) =>
            array(v, p).forEach((item, i) => fields(item, entities[key], `${p}[${i}]`))])),
        home: (v, p) => { fields(v, homeShape, p); },
    }, "snapshot");
    const snapshot = value as Snapshot;
    const unique = (values: string[], path: string) => {
        const set = new Set(values);
        if (set.size !== values.length) invalid(path, "重复值");
        return set;
    };
    for (const key of entityKeys) unique(snapshot[key].map(item => item.id), key);
    unique(snapshot.workTypes.map(item => item.name), "workTypes.name");
    const types = new Set(snapshot.workTypes.map(item => item.id));
    const works = new Map(snapshot.works.map(item => [item.id, item]));
    const experiences = new Map(snapshot.experiences.map(item => [item.id, item]));
    for (const work of snapshot.works) if (!types.has(work.typeId)) invalid(work.id, "作品类型不存在");
    unique(snapshot.experiences.filter(e => !e.completed).map(e => e.workId), "未完成经历的作品");
    for (const e of snapshot.experiences) {
        if (!works.has(e.workId)) invalid(e.id, "作品不存在");
        if ((!e.completed && e.completedAt !== null) ||
            (e.startedAt && e.completedAt && Date.parse(e.startedAt) > Date.parse(e.completedAt))) invalid(e.id, "完成事实或日期无效");
    }
    for (const r of snapshot.progressRecords) {
        const e = experiences.get(r.experienceId);
        const scale = e && works.get(e.workId)?.progressScale;
        if (!e || !scale || (scale.total !== null && r.progress > scale.total)) invalid(r.id, "经历不存在或进度超出计量范围");
        if (e && r.occurredAt && ((e.startedAt && Date.parse(r.occurredAt) < Date.parse(e.startedAt)) ||
            (e.completedAt && Date.parse(r.occurredAt) > Date.parse(e.completedAt)))) invalid(r.id, "进度日期超出经历范围");
    }
    for (const workId of unique(snapshot.home.workIds, "home.workIds")) if (!works.has(workId)) invalid(workId, "首页作品不存在");
    for (const c of snapshot.collections) {
        for (const workId of workReferences(c.content)) if (!works.has(workId)) invalid(c.id, `清单作品不存在 ${workId}`);
    }
    return snapshot;
}
