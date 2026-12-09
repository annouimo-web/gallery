import { SNAPSHOT_FILES, type Snapshot } from "../model.ts";
import { entities, entityKeys, fields, invalid, validateSnapshot } from "../../domain/agents/validation.ts";

export const json = (value: unknown) => JSON.stringify(value, null, 2) + "\n";
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const byId = (a: {id: string}, b: {id: string}) => compare(a.id, b.id);

export function canonical(snapshot: Snapshot): Snapshot {
    const sorted = {
        ...snapshot,
        workTypes: [...snapshot.workTypes].sort(byId),
        works: [...snapshot.works].sort(byId),
        experiences: [...snapshot.experiences].sort((a, b) => compare(a.workId, b.workId) || byId(a, b)),
        progressRecords: [...snapshot.progressRecords].sort((a, b) => compare(a.experienceId, b.experienceId) ||
            compare(a.occurredAt ?? "~", b.occurredAt ?? "~") || byId(a, b)),
        home: { workIds: [...snapshot.home.workIds] },
        collections: [...snapshot.collections].sort(byId),
    };
    for (const key of entityKeys) {
        Object.assign(sorted, { [key]: sorted[key].map(item => {
            const record: Record<string, unknown> = Object.fromEntries(Object.keys(entities[key]).map(field =>
                [field, item[field as keyof typeof item]]));
            const scale = "progressScale" in item && item.progressScale;
            if (scale) record.progressScale = { unit: scale.unit, total: scale.total };
            return record;
        }) });
    }
    return sorted;
}

export type SnapshotFiles = Record<string, string>;
export function encodeSnapshot(snapshot: Snapshot): SnapshotFiles {
    const data = canonical(validateSnapshot(snapshot));
    return Object.fromEntries(Object.entries(SNAPSHOT_FILES).map(([key, path]) => [
        path, json(key === "formatVersion" ? { formatVersion: data.formatVersion } : data[key as keyof Snapshot]),
    ]));
}
export function decodeSnapshot(files: SnapshotFiles): Snapshot {
    const entries = Object.entries(SNAPSHOT_FILES).map(([key, path]) => {
        if (!Object.hasOwn(files, path)) invalid(path, "缺少快照文件");
        const value: unknown = JSON.parse(files[path]);
        return [key, key === "formatVersion" ? fields(value, {
            formatVersion: (v, p) => { if (v !== 1) invalid(p, "不支持的快照版本"); },
        }, path).formatVersion : value];
    });
    return canonical(validateSnapshot(Object.fromEntries(entries)));
}
