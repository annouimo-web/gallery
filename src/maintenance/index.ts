import { BackupBaseError, BackupRevisionChanged, encodeSnapshot, type Backup, type BackupReceipt } from "../backup/index.ts";
import { workReferences } from "../domain/agents/validation.ts";
import type { Snapshot } from "../backup/model.ts";
import { D1Storage, type Database } from "../storage/agents/d1.ts";
import { comparePlan, parsePlan, PlanConflict, stable, type Difference } from "./agents/compare.ts";
import { applyDifference, verifyWrite } from "../storage/agents/snapshot-write.ts";

type Failure = {
    status: "invalid-plan" | "conflict" | "review-stale" | "backup-failed" | "database-failed" | "database-unconfirmed";
    message: string;
    conflicts?: string[];
};
function reviewNames(snapshot: Snapshot, difference: Difference, side: "before" | "after") {
    const typeIds = new Set<string>();
    const workIds = new Set(difference.home?.[side] ?? []);
    const experienceIds = new Set<string>();
    for (const delta of difference.entities) {
        const entity = delta[side];
        if (!entity) continue;
        if ("typeId" in entity) typeIds.add(entity.typeId);
        if ("workId" in entity) workIds.add(entity.workId);
        if ("experienceId" in entity) experienceIds.add(entity.experienceId);
        if ("content" in entity) for (const id of workReferences(entity.content)) workIds.add(id);
    }
    const experiences = snapshot.experiences.filter(e => experienceIds.has(e.id));
    for (const e of experiences) workIds.add(e.workId);
    return {
        workTypes: snapshot.workTypes.filter(t => typeIds.has(t.id)).map(({ id, name }) => ({ id, name })),
        works: snapshot.works.filter(w => workIds.has(w.id)).map(({ id, title }) => ({ id, title })),
        experiences: experiences.map(({ id, workId, startedAt }) => ({ id, workId, startedAt })),
    };
}
type ReviewNames = ReturnType<typeof reviewNames>;
export type PreviewResult = Failure | { status: "review"; difference: Difference; confirmation: string; before: ReviewNames; after: ReviewNames };
export type ConfirmationResult = Failure |
    { status: "unchanged" } |
    { status: "applied"; before: BackupReceipt; after: BackupReceipt } |
    { status: "applied-verification-failed" | "applied-backup-failed"; before: BackupReceipt; message: string };

const encoder = new TextEncoder();
const message = (error: unknown) => error instanceof Error ? error.message : "未知错误";
class ReviewBackupError extends Error {}
const failure = (error: unknown): Failure => error instanceof PlanConflict
    ? { status: "conflict", message: error.message, conflicts: error.conflicts }
    : { status: error instanceof ReviewBackupError ? "backup-failed" : "invalid-plan", message: message(error) };

export function createMaintenance(db: Database, backup: Backup, secret: string) {
    const store = new D1Storage(db);
    function key() {
        if (!secret || encoder.encode(secret).byteLength < 32) throw new Error("维护审核签名密钥未配置或不足 32 字节");
        return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    }

    async function prepare(input: unknown) {
        const plan = parsePlan(input);
        const base = await backup.readBase(plan.baseCommit).catch((error: unknown) => {
            if (error instanceof BackupBaseError) throw error;
            throw new ReviewBackupError(message(error));
        });
        const current = await store.readSnapshot();
        const { candidate, difference } = comparePlan(base, current.snapshot, plan);
        const reviewed = { plan, revision: current.revision, snapshot: encodeSnapshot(current.snapshot), difference };
        return { reviewed, current, candidate };
    }

    return {
        async preview(input: unknown): Promise<PreviewResult> {
            try {
                const { reviewed, current, candidate } = await prepare(input);
                const signature = await crypto.subtle.sign("HMAC", await key(), encoder.encode(stable(reviewed)));
                const confirmation = btoa(String.fromCharCode(...new Uint8Array(signature)));
                return { status: "review", difference: reviewed.difference, confirmation,
                    before: reviewNames(current.snapshot, reviewed.difference, "before"),
                    after: reviewNames(candidate, reviewed.difference, "after") };
            } catch (error) {
                return failure(error);
            }
        },

        async confirm(input: unknown, confirmation: string): Promise<ConfirmationResult> {
            let prepared: Awaited<ReturnType<typeof prepare>>;
            try {
                prepared = await prepare(input);
                const valid = typeof confirmation === "string" && /^[A-Za-z0-9+/]{43}=$/.test(confirmation) &&
                    await crypto.subtle.verify("HMAC", await key(), Uint8Array.from(atob(confirmation), c => c.charCodeAt(0)),
                        encoder.encode(stable(prepared.reviewed)));
                if (!valid) return { status: "review-stale", message: "方案或当前数据已变化，请重新预览并确认" };
            } catch (error) {
                return failure(error);
            }
            const { current, candidate, reviewed: { difference } } = prepared;
            if (!difference.entities.length && !difference.home) return { status: "unchanged" };

            let before: BackupReceipt;
            try {
                before = await backup.sync(current.revision);
            } catch (error) {
                return { status: error instanceof BackupRevisionChanged ? "review-stale" : "backup-failed", message: message(error) };
            }

            let revision: number;
            try {
                revision = await applyDifference(db, current.revision, difference);
            } catch (error) {
                const detail = message(error);
                // A constraint error proves rollback. Transport errors cannot prove whether
                // the D1 batch committed, so they require inspection before further action.
                const status = /SQLITE_CONSTRAINT|CHECK constraint failed/.test(detail) ? "database-failed" : "database-unconfirmed";
                return { status, message: detail };
            }

            let verified: Awaited<ReturnType<typeof verifyWrite>>;
            try {
                verified = await verifyWrite(db, revision, candidate);
            } catch (error) {
                return { status: "applied-verification-failed", before, message: message(error) };
            }
            try {
                return { status: "applied", before, after: await backup.sync(verified.revision) };
            } catch (error) {
                return { status: "applied-backup-failed", before, message: message(error) };
            }
        },
    };
}
