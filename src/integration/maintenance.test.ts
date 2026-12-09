import assert from "node:assert/strict";
import { test } from "node:test";
import { createBackup, encodeSnapshot, restoreEmptyDatabase } from "../backup/index.ts";
import type { Snapshot } from "../backup/model.ts";
import { createMaintenance, type PreviewResult } from "../maintenance/index.ts";
import type { ChangePlan } from "../maintenance/model.ts";
import { createGalleryStorage } from "../storage/index.ts";
import { D1Storage } from "../storage/agents/d1.ts";
import { workReferences } from "../domain/agents/validation.ts";
import { GitHubFixture } from "./backup-fixture.ts";
import { database } from "./fixture.ts";

const seed: Snapshot = {
    formatVersion: 1,
    workTypes: [{ id: "book", name: "图书" }, { id: "film", name: "电影" }],
    works: [
        { id: "b", title: "旧作品乙", creator: null, typeId: "film", releaseYear: null, progressScale: { unit: "章", total: null } },
        { id: "a", title: "旧作品甲", creator: "作者", typeId: "book", releaseYear: 2020, progressScale: { unit: "章", total: 20 } },
    ],
    experiences: [
        { id: "history", workId: "a", completed: true, completedAt: null, startedAt: null },
        { id: "live-a", workId: "a", completed: false, completedAt: null, startedAt: "2025-01-01T12:00:00.000Z" },
    ],
    progressRecords: [
        { id: "record", experienceId: "live-a", occurredAt: "2025-01-02T12:00:00.000Z", progress: 3.5 },
        { id: "old-record", experienceId: "history", occurredAt: null, progress: 4 },
    ],
    home: { workIds: ["b", "a"] },
    collections: [{ id: "saved", name: "私有清单", content: "**{{work:a}}** 和 `{{work:missing}}`", archived: false }],
};

const secret = "test-secret-at-least-thirty-two-bytes";
async function fixture(t: Parameters<typeof database>[0]) {
    const db = await database(t);
    await restoreEmptyDatabase(db, seed);
    const store = new D1Storage(db);
    const daily = createGalleryStorage(db);
    const github = new GitHubFixture();
    const backup = createBackup(db, github.remote);
    const first = await backup.sync();
    const maintenance = createMaintenance(db, backup, secret);
    const plan = (changes: Partial<ChangePlan> = {}): ChangePlan =>
        ({ formatVersion: 1, baseCommit: first.commit, description: "整理书目", ...changes });
    return { db, store, daily, github, backup, first, maintenance, plan };
}

function review(result: PreviewResult) {
    assert.equal(result.status, "review", JSON.stringify(result));
    return result;
}

test("备份完整，按固定顺序编码，无变化不提交，并恢复到另一隔离 D1", async t => {
    const { backup, github, first } = await fixture(t);
    assert.equal(first.changed, true);
    const again = await backup.sync();
    assert.deepEqual(again, { ...first, changed: false });
    assert.equal(github.commits, 1);
    const snapshot = await backup.readBase(first.commit);
    const files = encodeSnapshot(snapshot);
    assert.deepEqual(files, encodeSnapshot(seed));
    assert.deepEqual(JSON.parse(files["manifest.json"]), { formatVersion: 1 });
    assert.deepEqual(snapshot.works.map(w => w.id), ["a", "b"]);
    const history = snapshot.experiences.find(e => e.id === "history")!;
    assert.equal(history.completedAt, null);
    assert.equal(history.completed, true);
    const isolated = await database(t);
    assert.deepEqual(encodeSnapshot(await restoreEmptyDatabase(isolated, snapshot)), files);
    await assert.rejects(restoreEmptyDatabase(isolated, snapshot), /全新的空数据库/);
    await assert.rejects(backup.readBase("f".repeat(40)), /基础提交不存在/);
});

test("GitHub 验证私有性及精确分支，CAS 阻止并发覆盖", async t => {
    const { daily, backup, github } = await fixture(t);
    github.privateRepository = false;
    await assert.rejects(backup.sync(), /私有仓库/);
    github.privateRepository = true;
    github.branchRef = "refs/heads/other";
    await assert.rejects(backup.sync(), /分支引用/);
    github.branchRef = "refs/heads/snapshots/dev";
    await daily.addHome("a"); // 已有位置不动。
    await daily.removeHome("a");
    let release!: () => void;
    const barrier = new Promise<void>(resolve => { release = resolve; });
    let reached!: () => void;
    const entered = new Promise<void>(resolve => { reached = resolve; });
    github.beforeCommit = async () => {
        if (github.attempts === 2) {
            reached();
            await barrier;
        }
    };
    const old = backup.sync();
    await entered;
    try {
        await daily.addHome("a");
        assert.equal((await backup.sync()).changed, false);
        await daily.removeHome("b");
        assert.equal((await backup.sync()).changed, true);
    } finally {
        release();
    }
    await assert.rejects(old, /未确认快照提交/);
    assert.deepEqual((await backup.readBase(github.head)).home.workIds, ["a"]);
});

test("Markdown 仅识别真实文本，拒绝悬空引用及不合法结构、日期、数值", async t => {
    const { daily, maintenance, plan } = await fixture(t);
    assert.deepEqual(workReferences([
        "**{{work:a}}** [{{work:b}}](https://example.test/{{work:destination}})",
        "`{{work:inline}}` \\{{work:escaped}}",
        "",
        "    {{work:indented}}",
        "",
        "~~~",
        "{{work:fenced}}",
        "~~~",
        "",
        "<div>{{work:html-block}}</div>",
    ].join("\n")), ["a", "b"]);
    await assert.rejects(daily.createCollection({ name: "坏引用", content: "{{work:no}}", archived: false }), /不存在/);
    await daily.createCollection({ name: "代码示例", content: "`{{work:no}}`", archived: false });
    assert.equal((await maintenance.preview(plan({ works: { delete: ["a"] } }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ collections: { update: [{ id: "saved", content: "{{work:gone}}" }] } }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ experiences: { update: [{ id: "history", completedAt: "2025-02-30T12:00:00.000Z" }] } }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ progressRecords: { update: [{ id: "record", progress: Infinity }] } }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ works: { update: [{ id: "a", bogus: 1 } as never] } }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ works: { delete: ["a"], update: [{ id: "a", creator: null }] } }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ formatVersion: 2 as never }))).status, "invalid-plan");
    assert.equal((await maintenance.preview(plan({ baseCommit: "https://example.test" }))).status, "invalid-plan");
    const clean = await database(t);
    await assert.rejects(restoreEmptyDatabase(clean, { ...seed, home: { workIds: ["missing"] } }));
    assert.equal((await new D1Storage(clean).readSnapshot()).revision, 0);
});

test("字段三方合并保留无关修改，明确 null 与省略，嵌套须整体替换", async t => {
    const { db, store, maintenance, plan } = await fixture(t);
    await db.prepare("UPDATE works SET title=? WHERE id='a'").bind("当前标题").run();
    const input = plan({ works: { update: [{ id: "a", creator: null, progressScale: { unit: "集", total: null } }] },
        home: { workIds: ["a", "b"] } });
    const preview = review(await maintenance.preview(input));
    assert.equal((preview.difference.entities[0].after as Snapshot["works"][0]).title, "当前标题");
    assert.deepEqual(preview.difference.home, { before: ["b", "a"], after: ["a", "b"] });
    assert.deepEqual(preview.before.works.map(w => w.id).sort(), ["a", "b"]);
    assert.deepEqual(preview.after.workTypes, [{ id: "book", name: "图书" }]);
    assert.deepEqual(preview.difference.reinterpretedProgress.map(item => item.id).sort(), ["old-record", "record"]);
    assert.equal((await maintenance.preview(plan({ works: { update: [{ id: "a", title: "另一标题" }] } }))).status, "conflict");
    assert.equal((await maintenance.preview(plan({ works: { update: [{ id: "a", progressScale: { unit: "集" } as never }] } }))).status, "invalid-plan");
    assert.equal((await maintenance.confirm(input, preview.confirmation)).status, "applied");
    assert.deepEqual(await store.getWork("a"), { ...seed.works[1], title: "当前标题", creator: null, progressScale: { unit: "集", total: null } });
    assert.deepEqual(await store.getHome(), { workIds: ["a", "b"] });
    assert.equal((await maintenance.confirm(input, preview.confirmation)).status, "review-stale");
});

test("同一方案内 UUID 引用，可原子变更名称、合并作品和转移经历、进度及引用", async t => {
    const { store, maintenance, plan } = await fixture(t);
    const workId = crypto.randomUUID();
    const progressId = crypto.randomUUID();
    const input = plan({
        workTypes: { update: [{ id: "film", name: "图书" }, { id: "book", name: "电影" }] },
        works: { create: [{ ...seed.works[1], id: workId, title: "合并后" }], delete: ["a"] },
        experiences: { update: [{ id: "history", workId }, { id: "live-a", workId }] },
        progressRecords: { create: [{ id: progressId, experienceId: "live-a", progress: 7, occurredAt: null }] },
        collections: { update: [{ id: "saved", content: `{{work:${workId}}}` }] },
        home: { workIds: [workId, "b"] },
    });
    const result = await maintenance.confirm(input, review(await maintenance.preview(input)).confirmation);
    assert.equal(result.status, "applied", JSON.stringify(result));
    assert.equal(await store.getWork("a"), null);
    assert.deepEqual((await store.listExperiences(workId)).map(e => e.id), ["live-a", "history"]);
    assert.deepEqual((await store.listProgress("live-a")).map(r => r.id), ["record", progressId]);
    assert.deepEqual(await store.getHome(), { workIds: [workId, "b"] });
});

test("拒绝伪造签名、替换方案及审核后变更；在备份后发生写入时也拒绝整批", async t => {
    const { daily, store, maintenance, plan, github } = await fixture(t);
    const input = plan({ works: { update: [{ id: "a", creator: null }] } });
    const preview = review(await maintenance.preview(input));
    assert.equal((await maintenance.confirm(input, "fake")).status, "review-stale");
    assert.equal((await maintenance.confirm({ ...input, description: "替换后" }, preview.confirmation)).status, "review-stale");
    await daily.removeHome("b");
    assert.equal((await maintenance.confirm(input, preview.confirmation)).status, "review-stale");
    const newPreview = review(await maintenance.preview(input));
    github.beforeCommit = () => daily.addHome("b");
    const result = await maintenance.confirm(input, newPreview.confirmation);
    assert.equal(result.status, "database-failed", JSON.stringify(result));
    assert.equal((await store.getWork("a"))?.creator, "作者");
    assert.deepEqual(await store.getHome(), { workIds: ["a", "b"] });
});

test("批次末尾的数据库约束失败回滚先前所有对象、首页及修订号", async t => {
    const { db, store, maintenance, plan } = await fixture(t);
    const input = plan({
        works: { update: [{ id: "a", creator: null }] },
        collections: { update: [{ id: "saved", archived: true }] },
        home: { workIds: ["a", "b"] },
    });
    const preview = review(await maintenance.preview(input));
    const before = await store.readSnapshot();
    await db.prepare("CREATE TRIGGER test_failure BEFORE INSERT ON home_items WHEN NEW.work_id='b' BEGIN SELECT RAISE(ABORT,'forced failure'); END").run();
    const result = await maintenance.confirm(input, preview.confirmation);
    assert.equal(result.status, "database-failed", JSON.stringify(result));
    assert.deepEqual(await store.readSnapshot(), before);
});

for (const outcome of ["failed", "uncertain"] as const) {
    test(`前备份${outcome}阻止写入；后备份${outcome}可单独重试，无重复修改`, async t => {
        const { daily, store, maintenance, plan, backup, github } = await fixture(t);
        await daily.removeHome("b");
        const input = plan({ works: { update: [{ id: "a", creator: null }] } });
        const preview = review(await maintenance.preview(input));
        const key = outcome === "failed" ? "failAt" : "loseResponseAt";
        github[key] = 2;
        assert.equal((await maintenance.confirm(input, preview.confirmation)).status, "backup-failed");
        assert.equal((await store.getWork("a"))?.creator, "作者");

        github[key] = outcome === "failed" ? 4 : 3;
        const result = await maintenance.confirm(input, preview.confirmation);
        assert.equal(result.status, "applied-backup-failed", JSON.stringify(result));
        assert.equal((await store.getWork("a"))?.creator, null);
        const { revision } = await store.readSnapshot();
        assert.equal((await maintenance.confirm(input, preview.confirmation)).status, "review-stale");
        assert.equal((await backup.sync()).changed, outcome === "failed");
        assert.equal((await store.readSnapshot()).revision, revision);
        assert.equal((await backup.readBase(github.head)).works.find(w => w.id === "a")?.creator, null);
    });
}

test("两次并发确认只有一次生效，后续日常备份仍然可用", async t => {
    const { maintenance, plan, backup, store } = await fixture(t);
    const input = plan({ works: { update: [{ id: "a", creator: null }] } });
    const preview = review(await maintenance.preview(input));
    const results = await Promise.all([
        maintenance.confirm(input, preview.confirmation),
        maintenance.confirm(input, preview.confirmation),
    ]);
    assert.equal(results.filter(result => result.status === "applied").length, 1, JSON.stringify(results));
    assert.equal((await store.getWork("a"))?.creator, null);
    assert.equal((await backup.sync()).changed, false);
});

test("数据库响应丢失时报告写入不确定，重新确认无法重复已提交的修改", async t => {
    const { db, maintenance, backup, plan, store } = await fixture(t);
    const input = plan({ works: { update: [{ id: "a", creator: null }] } });
    const preview = review(await maintenance.preview(input));
    const connection = {
        prepare: db.prepare.bind(db),
        async batch<T>(statements: ReturnType<typeof db.prepare>[]) {
            const results = await db.batch<T>(statements);
            if (statements.length === 4) throw new Error("connection lost after D1 committed");
            return results;
        },
    };
    const service = createMaintenance(connection, backup, secret);
    assert.equal((await service.confirm(input, preview.confirmation)).status, "database-unconfirmed");
    assert.equal((await store.getWork("a"))?.creator, null);
    assert.equal((await service.confirm(input, preview.confirmation)).status, "review-stale");
    assert.equal((await backup.sync()).changed, true);
});

test("数据库已提交但写后快照异常时单独报告并停止自动后备份", async t => {
    const { db, maintenance, github, plan, store } = await fixture(t);
    const input = plan({ works: { update: [{ id: "a", creator: null }] } });
    const preview = review(await maintenance.preview(input));
    await db.prepare("CREATE TRIGGER test_drift AFTER UPDATE ON works WHEN NEW.id='a' BEGIN UPDATE works SET title='side effect' WHERE id='b'; END").run();
    assert.equal((await maintenance.confirm(input, preview.confirmation)).status, "applied-verification-failed");
    assert.equal(github.commits, 1);
    assert.equal((await store.getWork("a"))?.creator, null);
    assert.equal((await store.getWork("b"))?.title, "side effect");
});
