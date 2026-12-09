import { D1Storage, type Database } from "../storage/agents/d1.ts";
import { decodeSnapshot, encodeSnapshot } from "./agents/files.ts";
import { BackupCommitNotFound, type BackupRemote } from "./agents/github.ts";

export class BackupBaseError extends Error {}
export class BackupRevisionChanged extends Error {}
export interface BackupReceipt {
    commit: string;
    changed: boolean;
    revision: number;
}

export function createBackup(db: Database, remote: BackupRemote) {
    const store = new D1Storage(db);
    return {
        async readBase(commit: string) {
            const head = await remote.head();
            let files: Awaited<ReturnType<BackupRemote["read"]>>;
            try {
                await remote.assertAncestor(commit, head);
                files = await remote.read(commit);
            } catch (error) {
                if (error instanceof BackupCommitNotFound) throw new BackupBaseError(error.message);
                throw error;
            }
            try {
                return decodeSnapshot(files);
            } catch (error) {
                throw new BackupBaseError(error instanceof Error ? error.message : "基础快照无效");
            }
        },

        async sync(expectedRevision?: number): Promise<BackupReceipt> {
            // Capture the Git head before reading D1. A concurrent backup can only win
            // if it still owns this head, and an older revision cannot overwrite it.
            const head = await remote.head();
            const current = await store.readSnapshot();
            if (expectedRevision !== undefined && current.revision !== expectedRevision) throw new BackupRevisionChanged("数据库修订号已变化，请重新预览");
            const files = encodeSnapshot(current.snapshot);
            const previous = await remote.read(head, files);
            const previousCanonical = Object.keys(previous).length ? encodeSnapshot(decodeSnapshot(previous)) : {};
            const same = Object.entries(files).every(([path, contents]) => previousCanonical[path] === contents);
            if (same) {
                if (await remote.head() !== head) throw new Error("核实快照时备份分支已变化");
                return { commit: head, changed: false, revision: current.revision };
            }
            const commit = await remote.commit(head, files);
            const confirmed = await remote.read(commit, files);
            if (!Object.entries(files).every(([path, contents]) => confirmed[path] === contents) ||
                await remote.head() !== commit) throw new Error("无法核实已提交的备份快照");
            return { commit, changed: true, revision: current.revision };
        },
    };
}

export type Backup = ReturnType<typeof createBackup>;
export { restoreEmptyDatabase } from "../storage/agents/snapshot-write.ts";
export { decodeSnapshot, encodeSnapshot } from "./agents/files.ts";
