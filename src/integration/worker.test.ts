import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { convertV4MiniflareOptions, Miniflare, Log, LogLevel, Response as LocalResponse } from "miniflare";
import { GitHubFixture } from "./backup-fixture.ts";
import { migrateLocal } from "../storage/agents/local-schema.ts";

test("构建产物通过真正的 Service Binding RPC 暴露分离的公开和管理入口", async t => {
    const github = new GitHubFixture();
    const mf = new Miniflare(convertV4MiniflareOptions({
        log: new Log(LogLevel.NONE),
        workers: [
            {
                name: "caller",
                modules: true,
                compatibilityDate: "2026-12-09",
                serviceBindings: {
                    PUBLIC: { name: "gallery", entrypoint: "GalleryPublic" },
                    ADMIN: { name: "gallery", entrypoint: "GalleryAdmin" },
                    DEFAULT: "gallery",
                },
                script: `
                    export default { async fetch(_request, env) {
                        const type = await env.ADMIN.createWorkType({name: "Book"});
                        const input = {typeId: type.id, creator: null, releaseYear: null, progressScale: {unit: "page", total: 100}};
                        const privateWork = await env.ADMIN.createWork({...input, title: "Only collected"});
                        const publicWork = await env.ADMIN.createWork({...input, title: "In the catalog"});
                        await env.ADMIN.createCollection({name: "Private", content: "{{work:" + privateWork.id + "}}", archived: false});
                        const experience = await env.ADMIN.startExperience(publicWork.id);
                        await env.ADMIN.recordProgress(experience.id, 8.5);
                        const homeView = await env.ADMIN.getHomeView();
                        const detailView = await env.ADMIN.getWorkView(publicWork.id);
                        const libraryView = await env.ADMIN.getLibraryView();
                        const summaries = await env.ADMIN.listCollectionSummaries();
                        const collectionView = await env.ADMIN.getCollectionView(summaries[0].id);
                        const first = await env.ADMIN.backupNow();
                        const plan = {
                            formatVersion: 1, baseCommit: first.commit, description: "Correct collected title",
                            works: { update: [{ id: privateWork.id, title: "Corrected collected title" }] },
                        };
                        const review = await env.ADMIN.previewPlan(plan);
                        const result = await env.ADMIN.confirmPlan(plan, review.confirmation);
                        const hiddenMethods = await Promise.allSettled([
                            env.PUBLIC.listWorks(), env.PUBLIC.listCollections(), env.PUBLIC.backupNow(), env.PUBLIC.getOverview(),
                            env.PUBLIC.confirmPlan({}, ""), env.DEFAULT.listWorks(), env.PUBLIC.getHomeView(), env.PUBLIC.getWorkView(publicWork.id),
                        ]);
                        return Response.json({
                            catalog: await env.PUBLIC.getCatalog(),
                            home: await env.ADMIN.getHome(),
                            privateCollections: await env.ADMIN.listCollections(),
                            denied: hiddenMethods.map(item => item.status),
                            publicWork, privateWork, homeView, detailView, libraryView, summaries, collectionView,
                            review: review.status, result: result.status,
                        });
                    }};
                `,
            },
            {
                name: "gallery",
                modules: true,
                compatibilityDate: "2026-12-09",
                scriptPath: fileURLToPath(new URL("../../.wrangler/build/worker.js", import.meta.url)),
                d1Databases: { DB: "00000000-0000-4000-8000-000000000001" },
                cronTriggers: ["0 4 * * *"],
                bindings: {
                    BACKUP_REPOSITORY: "example/private-gallery", BACKUP_BRANCH: "snapshots/dev",
                    BACKUP_TOKEN: "test-secret", REVIEW_SECRET: "test-secret-at-least-thirty-two-bytes",
                },
                outboundService: async request => {
                    const response = await github.fetch(request.url, {
                        method: request.method, headers: Array.from(request.headers),
                        redirect: "manual", body: request.method === "POST" ? await request.text() : undefined,
                    });
                    return new LocalResponse(await response.text(), {
                        status: response.status, headers: Array.from(response.headers),
                    });
                },
            },
        ],
    }));
    t.after(() => mf.dispose());
    await migrateLocal(await mf.getD1Database("DB", "gallery"));
    const response = await mf.dispatchFetch("http://localhost");
    const text = await response.text();
    assert.equal(response.status, 200, text);
    const { catalog, home, privateCollections, denied, publicWork, privateWork, homeView, detailView, libraryView, summaries, collectionView, review, result } = JSON.parse(text);
    assert.equal(review, "review");
    assert.equal(result, "applied");
    assert.equal(github.commits, 2);
    assert.deepEqual(denied, Array(8).fill("rejected"));
    for (const view of [homeView, detailView]) {
        assert.deepEqual(view.works.map((w: {id: string}) => w.id), [publicWork.id]);
        assert.equal(view.experiences.length, 1);
        assert.equal(view.progressRecords.length, 1);
        assert.equal(view.progressRecords[0].progress, 8.5);
        assert.deepEqual(view.home.workIds, [publicWork.id]);
        assert.deepEqual(view.collections, []);
    }
    assert.equal(libraryView.works.length, 2);
    assert.equal(libraryView.experiences.length, 1);
    assert.deepEqual(libraryView.progressRecords, []);
    assert.equal(summaries.length, 1);
    assert.equal("content" in summaries[0], false);
    assert.equal(collectionView.collections.length, 1);
    assert.match(collectionView.collections[0].content, new RegExp(privateWork.id));
    assert.deepEqual(collectionView.progressRecords, []);
    assert.deepEqual(home.workIds, [publicWork.id]);
    assert.equal(privateCollections.length, 1);
    assert.deepEqual(catalog, {
        types: [{ id: publicWork.typeId, name: "Book" }],
        works: [{
            id: publicWork.id, typeId: publicWork.typeId, title: "In the catalog",
            progress: { value: 8.5, scale: { unit: "page", total: 100 } }, completed: false, previouslyCompleted: false,
        }],
    });
    const worker = await mf.getWorker("gallery");
    assert.equal((await worker.scheduled({ cron: "0 4 * * *" })).outcome, "ok");
    assert.equal(github.commits, 2);
    const status = await worker.fetch("http://localhost/").then(result => result.status).catch(() => 500);
    assert.ok(status >= 400);
});
