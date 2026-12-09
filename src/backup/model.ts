import type { Collection, Experience, Home, ProgressRecord, Work, WorkType } from "../domain/model.ts";

/** 完整业务快照，独立于 SQL 表结构；Git 提交标识快照版本。 */
export const SNAPSHOT_FORMAT_VERSION = 1;

export interface Snapshot {
    formatVersion: typeof SNAPSHOT_FORMAT_VERSION;
    workTypes: WorkType[];
    works: Work[];
    experiences: Experience[];
    progressRecords: ProgressRecord[];
    home: Home;
    collections: Collection[];
}

/** manifest 仅保存 formatVersion；六份业务文件同属一个 Git 提交。 */
export const SNAPSHOT_FILES = {
    formatVersion: "manifest.json",
    workTypes: "work-types.json",
    works: "works.json",
    experiences: "experiences.json",
    progressRecords: "progress-records.json",
    home: "home.json",
    collections: "collections.json",
} as const satisfies Record<keyof Snapshot, string>;
