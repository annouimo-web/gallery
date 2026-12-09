import { spawnSync } from "node:child_process";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { decodeSnapshot, encodeSnapshot, restoreEmptyDatabase } from "../src/backup/index.ts";
import { json } from "../src/backup/agents/files.ts";
import { summarizePublicWorks } from "../src/domain/public.ts";
import { parseRules } from "../src/migration/agents/input.ts";
import { digest, migrateHistorical } from "../src/migration/index.ts";
import { createGalleryStorage } from "../src/storage/index.ts";
import { migrateLocal } from "../src/storage/agents/local-schema.ts";

async function main() {
    const [input, destination, rulesPath, ...extra] = process.argv.slice(2);
    if (!input || !destination || extra.length) {
        console.error("用法：npm run migrate:historical -- <原始导出 JSON> <新建私有输出目录> [例外 JSON]");
        process.exitCode = 1;
        return;
    }
    const target = resolve(destination);
    const parent = await realpath(dirname(target));
    const git = spawnSync("git", ["-C", parent, "rev-parse", "--is-inside-work-tree", "--is-bare-repository"], { encoding: "utf8" });
    if (git.error || git.stdout?.split(/\s+/).includes("true")) {
        throw new Error("输出目录需要位于 Git 工作树之外");
    }
    const output = join(parent, basename(target));
    const [sourceBytes, rulesBytes] = await Promise.all([readFile(input), rulesPath ? readFile(rulesPath) : null]);
    const rules = parseRules(rulesBytes ? JSON.parse(rulesBytes.toString("utf8")) : {});
    const converted = migrateHistorical(JSON.parse(sourceBytes.toString("utf8")), rules);
    process.umask(0o077);
    await mkdir(output, { mode: 0o700 });
    const report = {
        sourceSHA256: digest(sourceBytes),
        rulesSHA256: rulesBytes && digest(rulesBytes),
        ...converted.comparisons,
        issues: converted.issues, mappings: converted.mappings,
        isolation: { restored: false, overviewMatched: false, catalogMatched: false },
        snapshotSHA256: {} as Record<string, string>,
        confirmationChecks: [] as {workId: string; round: number; latestMatched: boolean; nextWriteAndUndoMatched: boolean}[],
    };
    try {
        const files = encodeSnapshot(converted.snapshot);
        report.snapshotSHA256 = Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, digest(bytes)]));
        const snapshotDir = join(output, "snapshot");
        await mkdir(snapshotDir);
        for (const [path, contents] of Object.entries(files)) await writeFile(join(snapshotDir, path), contents, { flag: "wx" });
        const mf = new Miniflare(convertV4MiniflareOptions({
            modules:true, script:"export default {}", d1Databases:{ DB:"00000000-0000-4000-8000-000000000001" },
        }));
        try {
            const db = await mf.getD1Database("DB");
            await migrateLocal(db);
            const verified = await restoreEmptyDatabase(db, decodeSnapshot(files));
            report.isolation.restored = JSON.stringify(encodeSnapshot(verified)) === JSON.stringify(files);
            const store = createGalleryStorage(db);
            const overview = await store.getOverview();
            report.isolation.overviewMatched = JSON.stringify(encodeSnapshot(overview)) === JSON.stringify(files);
            const expectedCatalog = summarizePublicWorks(verified.works, verified.experiences, verified.progressRecords);
            const catalog = await store.getPublicCatalog();
            report.isolation.catalogMatched = JSON.stringify(catalog.works) === JSON.stringify(expectedCatalog) &&
                JSON.stringify(catalog.types) === JSON.stringify(verified.workTypes);
            if (Object.values(report.isolation).includes(false)) throw new Error("隔离读取不一致");
            for (const confirmation of rules.confirmations ?? []) {
                const match = converted.mappings.find(work => work.workId === confirmation.workId)
                    ?.currentProgress.find(item => item.round === confirmation.round);
                const check = {workId: confirmation.workId, round: confirmation.round,
                    latestMatched:false, nextWriteAndUndoMatched:false};
                report.confirmationChecks.push(check);
                if (!match) continue;
                const id = match.experienceId;
                check.latestMatched = (await store.listProgress(id))[0]?.progress === confirmation.progress;
                if (!check.latestMatched) continue;
                const probe = confirmation.progress === 0 ? 0.5 : 0;
                const created = await store.recordProgress(id, probe);
                if (!created || (await store.listProgress(id))[0]?.id !== created.id) continue;
                await store.undoProgress(id, created.id);
                check.nextWriteAndUndoMatched = JSON.stringify(encodeSnapshot(await store.getOverview())) === JSON.stringify(files);
            }
            if (report.confirmationChecks.some(c => !c.latestMatched || !c.nextWriteAndUndoMatched)) {
                throw new Error("人工确认进度的后续写入验收失败");
            }

        } finally {
            await mf.dispose();
        }
    } catch (error) {
        report.issues.push({ severity:"blocking",code:"isolation-or-snapshot-failed",detail:error instanceof Error ? error.message : String(error) });
    }
    await writeFile(join(output, "migration-report.json"), json(report), { flag:"wx" });
    await writeFile(join(output, "log-mapping.json"), json(converted.trace), { flag:"wx" });
    if (report.issues.some(issue => issue.severity === "blocking")) {
        console.error("私有候选与报告已生成，仍有阻断项。");
        process.exitCode = 2;
    } else {
        console.log("私有候选已生成，隔离恢复、管理总览及公开目录核对通过。");
    }
}

try {
    await main();
} catch {
    console.error("历史迁移失败，请核对导出和配置格式、目标目录及权限。详细数据仅在本地处理。");
    process.exitCode = 1;
}
