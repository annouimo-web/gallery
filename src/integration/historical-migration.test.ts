import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodeSnapshot, restoreEmptyDatabase } from "../backup/index.ts";
import { migrateHistorical } from "../migration/index.ts";
import type { LegacyLog, LegacyWork } from "../migration/agents/input.ts";
import { createGalleryStorage } from "../storage/index.ts";
import { database } from "./fixture.ts";

const oldWork = (id: string, fields: Partial<LegacyWork> = {}): LegacyWork => ({
    id, title:id, type:"Book", creator:"", release_year:null, total_progress:12,
    short_review:"synthetic review stays in source", long_review_url:"", deleted_at:null, date_precision:"day", ...fields,
});
const oldLog = (work: string, seq: number, status: LegacyLog["status"], progress: number, fields: Partial<LegacyLog> = {}): LegacyLog => ({
    id:`${work}-${seq}`, work_id:work, seq, round:1, event:"both", status, progress, total_snapshot:12,
    logged_on:`2025-01-${String(seq).padStart(2,"0")}`, logged_at:null, source:"user", inferred:0, ...fields,
});
function fixture(works: LegacyWork[], logs: LegacyLog[]) {
    return {
        works, logs, import_batches: [], exportedAt:"2025-02-01T12:00:00.000Z", source:{method:"synthetic"},
        schema:["works","logs","import_batches"].map(name=>({type:"table",name,sql:`CREATE TABLE ${name}(id TEXT)`})),
        columns:{works:Object.keys(works[0]),logs:Object.keys(logs[0]),import_batches:["id"]},
        counts:{works:works.length,logs:logs.length,import_batches:0},
    };
}

test("转换旧轮次及日志事实，保持二元占位、状态进度、倒退、仅收录和未知完成的语义", async t => {
    const works = [
        oldWork("multi",{date_precision:"unknown"}), oldWork("wish"), oldWork("binary",{total_progress:1}),
        oldWork("cycle",{total_progress:24}), oldWork("old-pause",{type:"Anime"}),
    ];
    const logs = [
        oldLog("multi",1,"reading",0,{total_snapshot:1}),
        oldLog("multi",2,"reading",1,{total_snapshot:1}),
        oldLog("multi",3,"reading",3),
        oldLog("multi",4,"paused",3,{event:"status"}),
        oldLog("multi",5,"reading",0,{event:"status"}),
        oldLog("multi",6,"done",4,{event:"status"}),
        oldLog("multi",7,"reading",0,{round:2}),
        oldLog("multi",8,"done",5,{round:2}),
        oldLog("wish",1,"wish",0),
        oldLog("binary",2,"done",1,{total_snapshot:1,source:"migration",inferred:1}),
        oldLog("old-pause",1,"paused",2),
        oldLog("cycle",1,"reading",0,{total_snapshot:20}),
        oldLog("cycle",2,"reading",6,{total_snapshot:20}),
    ];
    const raw = fixture(works,logs);
    const rules = {units:{cycle:"期"},compatibleTotals:{cycle:[20]},homeWorkIds:["cycle"]};
    const result = migrateHistorical(raw,rules);
    assert.equal(result.trace.length, logs.length);
    assert.ok(result.trace.every(entry=>entry.decisions.length));
    assert.equal(result.issues.filter(issue=>issue.severity==="blocking").length,0);
    const { snapshot } = result;
    assert.equal(snapshot.works.length, works.length);
    assert.equal(snapshot.works.find(w=>w.id==="binary")?.progressScale,null);
    assert.deepEqual(snapshot.works.find(w=>w.id==="cycle")?.progressScale,{unit:"期",total:24});
    assert.deepEqual(snapshot.home.workIds,["cycle"]);
    assert.equal(snapshot.experiences.filter(e=>e.workId==="wish").length,0);
    assert.equal(snapshot.experiences.find(e=>e.workId==="binary")?.startedAt,null);
    assert.equal(snapshot.experiences.find(e=>e.workId==="binary")?.completed,true);
    const multi = snapshot.experiences.filter(e=>e.workId==="multi");
    assert.deepEqual(multi.map(e=>[e.startedAt,e.completedAt]),[
        ["2025-01-01T04:00:00.000Z","2025-01-06T04:00:00.000Z"],
        ["2025-01-07T04:00:00.000Z",null],
    ]);
    assert.deepEqual(snapshot.progressRecords.filter(r=>r.experienceId===multi[0].id).map(r=>[r.id,r.progress]),[
        ["multi-3",3],["multi-5",0],["multi-6",4],
    ]);
    assert.equal(snapshot.progressRecords.find(r=>r.id==="multi-8")?.occurredAt,null);
    const files = encodeSnapshot(snapshot);
    assert.deepEqual(files,encodeSnapshot(migrateHistorical(fixture([...works].reverse(),[...logs].reverse()),rules).snapshot));
    const db = await database(t);
    await restoreEmptyDatabase(db,snapshot);
    const storage = createGalleryStorage(db);
    assert.deepEqual(encodeSnapshot(await storage.getOverview()),files);
    assert.deepEqual((await storage.getPublicCatalog()).works.map(w=>w.id).sort(),["binary","cycle","multi","old-pause"]);
});

test("人工确认保留旧未知日期，成为当前进度，后续正常记录可成为最新并撤销", async t => {
    const raw = fixture([oldWork("active")],[
        oldLog("active",1,"reading",0),
        oldLog("active",2,"reading",2),
        oldLog("active",3,"paused",3,{inferred:1}),
    ]);
    const baseline = migrateHistorical(raw);
    assert.ok(baseline.issues.some(i=>i.code==="latest-progress-disagrees-with-seq"&&i.severity==="blocking"));
    const {snapshot,issues} = migrateHistorical(raw,{
        confirmations:[{workId:"active",round:1,progress:3,confirmedAt:"2025-02-01T04:00:00.000Z",reason:"synthetic evidence"}],
    });
    assert.ok(!issues.some(i=>i.severity==="blocking"));
    assert.equal(snapshot.progressRecords.find(r=>r.id==="active-3")?.occurredAt,null);
    const db = await database(t);
    await restoreEmptyDatabase(db,snapshot);
    const store = createGalleryStorage(db);
    const id = snapshot.experiences[0].id;
    assert.equal((await store.listProgress(id))[0].progress,3);
    const newRecord = await store.recordProgress(id,4);
    assert.ok(newRecord);
    assert.equal((await store.listProgress(id))[0].id,newRecord.id);
    await store.undoProgress(id,newRecord.id);
    assert.deepEqual(encodeSnapshot(await store.getOverview()),encodeSnapshot(snapshot));
});

test("有歧义的轮次、单位和日期均留痕，不生成虚假经历或时间", () => {
    const raw = fixture([oldWork("overlap"),oldWork("scale")],[
        oldLog("overlap",1,"reading",0),
        oldLog("overlap",2,"reading",0,{round:2}),
        oldLog("scale",1,"wish",2),
        oldLog("scale",2,"reading",3,{total_snapshot:10,logged_on:"2025-02-31"}),
    ]);
    const result = migrateHistorical(raw);
    for (const code of ["overlapping-incomplete-rounds","wish-with-progress","incompatible-progress-scale","unreliable-date"]) {
        assert.ok(result.issues.some(i=>i.code===code),code);
    }
    assert.ok(result.snapshot.experiences.every(e=>e.workId!=="overlap"&&e.startedAt===null));
    assert.equal(result.snapshot.progressRecords.length,0);
    assert.throws(()=>migrateHistorical({...raw,counts:{...raw.counts,logs:0}}),/行数/);
});

test("CLI 只在新建私有目录写出快照和报告，重复运行不会覆盖", async t => {
    const dir = await mkdtemp(join(tmpdir(),"gallery-test-private-"));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    const raw = fixture([oldWork("safe")],[oldLog("safe",1,"reading",0)]);
    await writeFile(join(dir,"input.json"), JSON.stringify(raw));
    await mkdir(join(dir,"existing"));
    const run = (out:string) => promisify(execFile)(process.execPath,["scripts/migrate-historical.ts",join(dir,"input.json"),out]);
    await assert.rejects(run(join(dir,"existing")));
    await run(join(dir,"candidate"));
    assert.equal((await stat(join(dir,"candidate"))).mode & 0o777,0o700);
    assert.equal((await stat(join(dir,"candidate","snapshot","works.json"))).mode & 0o777,0o600);
    const report = JSON.parse(await readFile(join(dir,"candidate","migration-report.json"),"utf8"));
    assert.deepEqual(report.isolation,{restored:true,overviewMatched:true,catalogMatched:true});
    assert.equal(Object.keys(report.snapshotSHA256).length,7);
    await assert.rejects(run(join(dir,"candidate")));
});

test("只读源查询保留三表内容和 schema，返回单个完整 JSON 对象", async () => {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(":memory:");
    try {
        db.exec(`
            CREATE TABLE works (id, title, creator, release_year, type, total_progress, short_review, long_review_url,
                added_at, created_at, updated_at, legacy_id, deleted_at, sort_rank, date_precision);
            CREATE TABLE logs (id, work_id, seq, event, status, progress, total_snapshot, round, logged_on, logged_at,
                source, inferred, created_at);
            CREATE TABLE import_batches (id, source, works_sha, logs_sha, works_count, logs_count, created_at);
            INSERT INTO works VALUES ('w','Synthetic','',NULL,'Book',1,'source only','',NULL,0,0,NULL,NULL,NULL,'day');
            INSERT INTO logs VALUES ('l','w',1,'both','done',1,1,1,'2024-01-01',NULL,'user',0,0);
            INSERT INTO import_batches VALUES ('i','fixture','works-hash','logs-hash',1,1,0);
        `);
        const sql = await readFile(new URL("../migration/agents/legacy-export.sql", import.meta.url), "utf8");
        const data = JSON.parse(String(db.prepare(sql).get()!.dump));
        assert.deepEqual(data.counts,{works:1,logs:1,import_batches:1});
        assert.equal(data.works[0].short_review,"source only");
        assert.equal(data.import_batches[0].logs_sha,"logs-hash");
        assert.equal(migrateHistorical(data).snapshot.experiences[0].completed,true);
    } finally { db.close(); }
});

test("同轮重复完成保留最后完成事实及中间可靠日期；未知末次进度仅在已完成时降为审核", async t => {
    const raw = fixture([oldWork("reopened"),oldWork("finished"),oldWork("unfinished")],[
        oldLog("reopened",1,"reading",0),
        oldLog("reopened",2,"done",4),
        oldLog("reopened",3,"paused",4),
        oldLog("reopened",4,"reading",4),
        oldLog("reopened",5,"reading",1),
        oldLog("reopened",6,"reading",8),
        oldLog("reopened",7,"done",12),
        oldLog("finished",1,"reading",0),
        oldLog("finished",2,"reading",11),
        oldLog("finished",3,"done",12,{inferred:1}),
        oldLog("unfinished",1,"reading",0),
        oldLog("unfinished",2,"reading",4),
        oldLog("unfinished",3,"paused",5,{inferred:1}),
    ]);
    const {snapshot,issues,trace} = migrateHistorical(raw);
    const reopened = snapshot.experiences.find(e=>e.workId==="reopened")!;
    assert.equal(reopened.completedAt,"2025-01-07T04:00:00.000Z");
    assert.equal(snapshot.experiences.filter(e=>e.workId==="reopened").length,1);
    assert.equal(snapshot.progressRecords.find(r=>r.id==="reopened-5")?.occurredAt,"2025-01-05T04:00:00.000Z");
    assert.ok(trace.find(r=>r.id==="reopened-2")?.decisions.some(d=>d.includes("较早完成")));
    assert.ok(issues.some(i=>i.code==="repeated-completion"&&i.workId==="reopened"));
    assert.ok(issues.some(i=>i.code==="reading-after-completion-in-same-round"&&i.workId==="reopened"));
    assert.ok(issues.some(i=>i.code==="latest-progress-disagrees-with-seq"&&i.workId==="finished"&&i.severity==="review"));
    assert.ok(issues.some(i=>i.code==="latest-progress-disagrees-with-seq"&&i.workId==="unfinished"&&i.severity==="blocking"));
    assert.equal(snapshot.progressRecords.find(r=>r.id==="finished-3")?.occurredAt,null);
    assert.equal(snapshot.progressRecords.find(r=>r.id==="finished-3")?.progress,12);
    const db = await database(t);
    await restoreEmptyDatabase(db,snapshot);
    const catalog = (await createGalleryStorage(db).getPublicCatalog()).works;
    assert.equal(catalog.find(w=>w.id==="finished")?.completed,true);
    assert.equal(catalog.find(w=>w.id==="finished")?.progress,null);
});

test("人工确认的末轮切分和非真实进度排除不改写原日志，保留明确完成与可靠日期", async t => {
    const raw = fixture([oldWork("replay"),oldWork("extra")],[
        oldLog("replay",1,"reading",0),
        oldLog("replay",2,"done",4),
        oldLog("replay",3,"paused",4,{event:"status"}),
        oldLog("replay",4,"reading",4,{event:"status"}),
        oldLog("replay",5,"reading",1),
        oldLog("replay",6,"done",12),
        oldLog("extra",1,"reading",0),
        oldLog("extra",2,"reading",11),
        oldLog("extra",3,"done",12,{inferred:1}),
    ]);
    const rules = {splitBefore:{"replay-4":"人工确认重看"},ignoreProgress:{
        "replay-4":"恢复状态沿用旧位置","extra-3":"非实际观看补记",
    }};
    const result = migrateHistorical(raw,rules);
    assert.ok(!result.issues.some(i=>i.severity==="blocking"));
    assert.equal(result.snapshot.experiences.length,3);
    assert.ok(result.snapshot.experiences.every(e=>e.completed));
    const replay = result.snapshot.experiences.filter(e=>e.workId==="replay");
    assert.deepEqual(replay.map(e=>[e.startedAt,e.completedAt]),[
        ["2025-01-01T04:00:00.000Z","2025-01-02T04:00:00.000Z"],
        [null,"2025-01-06T04:00:00.000Z"],
    ]);
    assert.deepEqual(result.snapshot.progressRecords.filter(r=>r.experienceId===replay[1].id).map(r=>r.progress),[1,12]);
    assert.equal(result.trace.find(l=>l.id==="replay-4")?.round,1);
    assert.equal(result.trace.find(l=>l.id==="replay-4")?.targetRound,2);
    assert.equal(result.snapshot.progressRecords.find(r=>r.id==="extra-3"),undefined);
    assert.equal(result.snapshot.experiences.find(e=>e.workId==="extra")?.completedAt,null);
    assert.ok(migrateHistorical(raw,{splitBefore:{"replay-1":"错误起点"}}).issues.some(i=>i.code==="invalid-split-rule"));
    assert.ok(migrateHistorical(raw,{ignoreProgress:{"missing":"无记录"}}).issues.some(i=>i.code==="unmatched-ignore-progress-rule"));
    const db = await database(t);
    await restoreEmptyDatabase(db,result.snapshot);
    assert.deepEqual(encodeSnapshot(await createGalleryStorage(db).getOverview()),encodeSnapshot(result.snapshot));
});
