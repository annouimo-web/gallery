import { encodeSnapshot } from "../../backup/agents/files.ts";
import type { Snapshot } from "../../backup/model.ts";
import { entityKeys } from "../../domain/agents/validation.ts";
import type { Collection, Experience, ProgressRecord, Work, WorkType } from "../../domain/model.ts";
import { D1Storage, type Database, type Value } from "./d1.ts";
import type { Difference, EntityKey } from "../../maintenance/agents/compare.ts";

const tables = {
    workTypes: "work_types",
    works: "works",
    experiences: "experiences",
    progressRecords: "progress_records",
    collections: "collections",
};

function columns(item: Snapshot[EntityKey][number]): Record<string, Value> {
    if ("typeId" in item) {
        const w: Work = item;
        return { title: w.title, type_id: w.typeId, creator: w.creator, release_year: w.releaseYear,
            progress_unit: w.progressScale?.unit ?? null, progress_total: w.progressScale?.total ?? null };
    }
    if ("workId" in item) {
        const e: Experience = item;
        return { work_id: e.workId, started_at: e.startedAt, completed: Number(e.completed), completed_at: e.completedAt };
    }
    if ("experienceId" in item) {
        const r: ProgressRecord = item;
        return { experience_id: r.experienceId, occurred_at: r.occurredAt, progress: r.progress };
    }
    if ("content" in item) {
        const c: Collection = item;
        return { name: c.name, content: c.content, archived: Number(c.archived) };
    }
    const t: WorkType = item;
    return { name: t.name };
}

export async function applyDifference(db: Database, revision: number, difference: Difference) {
    const sql = (query: string, ...args: Value[]) => args.length ? db.prepare(query).bind(...args) : db.prepare(query);
    const statements = [
        // Deliberately violate CHECK on a stale revision inside the write transaction.
        sql("INSERT INTO gallery_revision (singleton, revision) VALUES (1, " +
            "CASE WHEN (SELECT revision FROM gallery_revision WHERE singleton = 1) = ?1 THEN ?1 ELSE -1 END) " +
            "ON CONFLICT(singleton) DO UPDATE SET revision = excluded.revision", revision),
        sql("PRAGMA defer_foreign_keys = ON"),
    ];

    // Read physical positions to preserve rows whose position stays the same. Use the revision
    // guard in the eventual batch to detect writes between this read and application.
    let homeInserts: ReturnType<Database["prepare"]>[] = [];
    if (difference.home) {
        const { results } = await db.prepare("SELECT work_id, position FROM home_items").all<{work_id: string; position: number}>();
        if (!results) throw new Error("无法读取首页位置");
        const desired = new Map(difference.home.after.map((id, position) => [id, position]));
        const before = new Map(results.map(item => [item.work_id, item.position]));
        for (const [id, position] of before) {
            if (desired.get(id) !== position) statements.push(sql("DELETE FROM home_items WHERE work_id = ?", id));
        }
        homeInserts = [...desired].filter(([id, position]) => before.get(id) !== position).map(([id, position]) =>
            sql("INSERT INTO home_items (work_id, position) VALUES (?, ?)", id, position));
    }

    // Temporary names and completed flags release immediate UNIQUE constraints during swaps.
    // All temporary values are confined to the transaction.
    for (const delta of difference.entities) {
        if (!delta.before || !delta.after) continue;
        if (delta.kind === "workTypes" && (delta.before as WorkType).name !== (delta.after as WorkType).name) {
            statements.push(sql("UPDATE work_types SET name = ? WHERE id = ?", crypto.randomUUID(), delta.id));
        }
        if (delta.kind === "experiences") {
            const before = delta.before as Experience;
            const after = delta.after as Experience;
            if (!before.completed && (after.completed || before.workId !== after.workId)) {
                statements.push(sql("UPDATE experiences SET completed = 1 WHERE id = ?", delta.id));
            }
        }
    }
    for (const delta of [...difference.entities].reverse()) {
        if (!delta.after) statements.push(sql(`DELETE FROM ${tables[delta.kind]} WHERE id = ?`, delta.id));
    }
    for (const delta of difference.entities) {
        if (!delta.after) continue;
        const table = tables[delta.kind];
        const values = columns(delta.after);
        const names = Object.keys(values);
        const params = Object.values(values);
        statements.push(delta.before
            ? sql(`UPDATE ${table} SET ${names.map(name => `${name} = ?`).join(", ")} WHERE id = ?`, ...params, delta.id)
            : sql(`INSERT INTO ${table} (id, ${names.join(", ")}) VALUES (?, ${names.map(() => "?").join(", ")})`, delta.id, ...params));
    }
    statements.push(...homeInserts, sql("SELECT revision FROM gallery_revision WHERE singleton = 1"));
    const results = await db.batch<{revision: number}>(statements);
    const written = results.at(-1)?.results?.[0]?.revision;
    if (results.some(result => !result.success) || written === undefined) throw new Error("无法确认 D1 写入结果");
    return written;
}

export async function verifyWrite(db: Database, revision: number, expected: Snapshot) {
    const actual = await new D1Storage(db).readSnapshot();
    if (actual.revision !== revision || JSON.stringify(encodeSnapshot(actual.snapshot)) !== JSON.stringify(encodeSnapshot(expected))) {
        throw new Error("事务提交后无法核实候选快照");
    }
    return actual;
}

export async function restoreEmptyDatabase(db: Database, snapshot: Snapshot) {
    // Validate before any writes. The caller supplies a migrated, isolated database.
    encodeSnapshot(snapshot);
    const current = await new D1Storage(db).readSnapshot();
    if (entityKeys.some(key => current.snapshot[key].length) || current.snapshot.home.workIds.length || current.revision !== 0) {
        throw new Error("恢复目标必须是全新的空数据库");
    }
    const revision = await applyDifference(db, current.revision, {
        entities: entityKeys.flatMap(kind => snapshot[kind].map(after => ({ kind, id: after.id, before: null, after }))),
        home: { before: [], after: snapshot.home.workIds },
        reinterpretedProgress: [],
    });
    return (await verifyWrite(db, revision, snapshot)).snapshot;
}
