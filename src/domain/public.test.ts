import { test } from "node:test";
import assert from "node:assert/strict";
import type { Work, Experience } from "./model.ts";
import { selectPublicWorks, summarizePublicWorks } from "./public.ts";

const work = (id: string): Work => ({ id, title: id, typeId: "book", creator: null, releaseYear: null, progressScale: null });
const experience = (workId: string, startedAt: string | null, completedAt: string | null = null): Experience =>
    ({ id: workId + String(startedAt), workId, startedAt, completed: completedAt !== null, completedAt });

test("按最近开始时间排列，重读仍只出现一次，完成时间不影响顺序", () => {
    const works = ["old", "new", "reread", "private"].map(work);
    const experiences = [
        experience("old", "2024-01-01T12:00:00Z", "2026-12-08T12:00:00Z"),
        experience("new", "2026-12-01T12:00:00Z"),
        experience("reread", "2023-01-01T12:00:00Z"),
        experience("reread", "2026-12-09T12:00:00Z"),
    ];
    assert.deepEqual(selectPublicWorks(works, experiences).map(w => w.id), ["reread", "new", "old"]);
    assert.deepEqual(works.map(w => w.id), ["old", "new", "reread", "private"]);
});

test("未知开始日期置后，同一时间稳定排序；未知日期不覆盖已知日期", () => {
    const works = ["z", "b", "a", "unknown"].map(work);
    const experiences = [
        experience("z", "2025-01-01T00:00:00Z"),
        experience("b", "2026-01-01T08:00:00+08:00"),
        experience("a", "2026-01-01T00:00:00Z"),
        experience("a", null),
        experience("unknown", null, "2026-12-09T00:00:00Z"),
    ];
    assert.deepEqual(selectPublicWorks(works, experiences).map(w => w.id), ["a", "b", "z", "unknown"]);
});

test("目录只返回最新经历摘要，不泄露日期、历史记录或仅收录作品", () => {
    const works = [{...work("a"), progressScale: {unit:"章",total:15}}, work("private"), work("b")];
    const old = experience("a", "2024-01-01", "2024-02-01");
    const latest = experience("a", "2026-01-01");
    const done = experience("b", "2025-01-01", "2025-02-01");
    const rows = summarizePublicWorks(works, [old, latest, done], [
        {id:"r1", experienceId:latest.id, occurredAt:"2026-01-02", progress:2},
        {id:"r2", experienceId:latest.id, occurredAt:"2026-01-03", progress:15},
    ]);
    assert.deepEqual(rows, [
        {id:"a", title:"a", typeId:"book", progress:{value:15,scale:{unit:"章",total:15}}, completed:false, previouslyCompleted:true},
        {id:"b", title:"b", typeId:"book", progress:null, completed:true, previouslyCompleted:false},
    ]);
});

test("完成日期未知仍公开为已完成；再次开始保留曾完成标记",()=>{
    const old={...experience("a",null),completed:true};
    assert.equal(summarizePublicWorks([work("a")],[old],[])[0].completed,true);
    const next=experience("a","2026-12-09");
    const row=summarizePublicWorks([work("a")],[old,next],[])[0];
    assert.equal(row.completed,false);
    assert.equal(row.previouslyCompleted,true);
});
