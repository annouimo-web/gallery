import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Miniflare } from "miniflare";
import { createGalleryStorage } from "../index.ts";
import { D1Storage } from "./d1.ts";
import type { Work } from "../../domain/model.ts";

const schema=await readFile(new URL("../../../migrations/0001_initial.sql",import.meta.url),"utf8");
async function fixture(t: {after(fn:()=>Promise<void>):void}) {
    const mf=new Miniflare({
        modules:true, script:"export default { fetch() { return new Response('test only'); } }",
        compatibilityDate:"2026-07-01", d1Databases:{DB:"00000000-0000-4000-8000-000000000001"},
    });
    t.after(()=>mf.dispose());
    const db=await mf.getD1Database("DB");
    const statements=schema.replace(/^--.*$/gm,"").split(";").map(s=>s.trim()).filter(Boolean);
    await db.batch(statements.map(sql=>db.prepare(sql)));
    const store=createGalleryStorage(db);
    // 固定 ID 模拟历史数据；日常新增通过高层入口生成 UUID。
    const seed = new D1Storage(db);
    await seed.createWorkType({id:"book",name:"图书"});
    const work=(id:string):Work=>({id,title:id,typeId:"book",creator:null,releaseYear:null,progressScale:{unit:"章",total:15}});
    await seed.createWork(work("a"));
    await seed.createWork({...work("b"),progressScale:null});
    await seed.createWork({...work("c"),progressScale:{unit:"集",total:null}});
    return {db,store};
}

test("六张表与约束：允许未知完成日期，拒绝矛盾事实和无效引用",async t=>{
    const {db,store}=await fixture(t);
    const tables=await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('work_types','works','experiences','progress_records','home_items','collections')").all();
    assert.equal(tables.results.length,6);
    await assert.rejects(db.prepare("INSERT INTO experiences(id,work_id,completed,completed_at) VALUES ('bad','a',0,'2026-12-09T00:00:00.000Z')").run());
    await assert.rejects(db.prepare("INSERT INTO experiences(id,work_id,completed) VALUES ('bad','missing',1)").run());
    await assert.rejects(db.prepare("UPDATE works SET progress_unit=NULL,progress_total=15 WHERE id='a'").run());
    await db.prepare("INSERT INTO experiences(id,work_id,completed) VALUES ('old','a',1)").run();
    assert.deepEqual(await store.listExperiences("a"),[{id:"old",workId:"a",startedAt:null,completed:true,completedAt:null}]);
    assert.equal((await store.getPublicCatalog()).works[0].completed,true);
    const e=await store.startExperience("a");
    assert.equal(e.completed,false);
    assert.deepEqual(await store.getHome(),{workIds:["a"]});
    assert.equal((await store.getPublicCatalog()).works[0].previouslyCompleted,true);
});
test("开始原子性、首页顺序、并发开始以及无计量作品",async t=>{
    const {db,store}=await fixture(t);
    await store.addHome("c");
    const outcomes=await Promise.allSettled([store.startExperience("a"),store.startExperience("a")]);
    assert.equal(outcomes.filter(r=>r.status==="fulfilled").length,1);
    assert.equal((await store.listExperiences("a")).length,1);
    await store.addHome("a");
    assert.deepEqual(await store.getHome(),{workIds:["c","a"]});
    await store.reorderHome({workIds:["c","a"]},{workIds:["a","c"]});
    assert.deepEqual(await store.getHome(),{workIds:["a","c"]});
    await assert.rejects(store.reorderHome({workIds:["c","a"]},{workIds:["a","c"]}));
    assert.deepEqual(await store.getHome(),{workIds:["a","c"]});
    // 模拟第二条 SQL 失败：整批必须回滚，不能留下半次经历。
    await db.prepare("CREATE TRIGGER reject_b BEFORE INSERT ON home_items WHEN NEW.work_id='b' BEGIN SELECT RAISE(ABORT,'test rollback'); END").run();
    await assert.rejects(store.startExperience("b"));
    assert.equal((await store.listExperiences("b")).length,0);
    await db.prepare("DROP TRIGGER reject_b").run();
    const b=await store.startExperience("b");
    await assert.rejects(store.recordProgress(b.id,1),/计量/);
    assert.deepEqual(await store.getHome(),{workIds:["a","c","b"]});
});
test("数值进度、精确撤销、完成与重新开始，公开范围不泄漏私人事实",async t=>{
    const {store}=await fixture(t);
    const e=await store.startExperience("a");
    const r=await store.recordProgress(e.id,5.5);
    assert.ok(r);
    assert.equal(await store.recordProgress(e.id,5.5),null);
    await assert.rejects(store.recordProgress(e.id,16));
    await assert.rejects(store.recordProgress(e.id,NaN));
    const end=await store.recordProgress(e.id,15);
    assert.ok(end);
    assert.equal((await store.listExperiences("a"))[0].completed,false);
    await assert.rejects(store.undoProgress(e.id,r.id));
    await store.undoProgress(e.id,end.id);
    assert.equal((await store.listProgress(e.id))[0].progress,5.5);
    const earlier=await store.recordProgress(e.id,2);
    assert.ok(earlier);
    assert.equal((await store.listProgress(e.id))[0].progress,2);
    const collection = await store.createCollection({name:"私人清单",content:"{{work:b}}",archived:false});
    await store.updateCollection({...collection,archived:true});
    assert.equal((await store.listCollections())[0].archived,true);
    assert.deepEqual((await store.getPublicCatalog()).works,[{id:"a",title:"a",typeId:"book",progress:{value:2,scale:{unit:"章",total:15}},completed:false,previouslyCompleted:false}]);
    await store.completeExperience(e.id);
    assert.equal((await store.listExperiences("a"))[0].completed,true);
    assert.deepEqual(await store.getHome(),{workIds:["a"]});
    await assert.rejects(store.undoProgress(e.id,earlier.id));
    await store.removeHome("a");
    const next=await store.startExperience("a");
    assert.equal((await store.listProgress(next.id)).length,0);
    assert.deepEqual(await store.getHome(),{workIds:["a"]});
    assert.equal((await store.getPublicCatalog()).works[0].previouslyCompleted,true);
    const c=await store.startExperience("c");
    assert.equal((await store.recordProgress(c.id,999))?.progress,999);
});

test("日常新增由后端统一生成 UUID，历史 ID 仍然有效",async t=>{
    const {store}=await fixture(t);
    const type=await store.createWorkType({name:"动画"});
    const work=await store.createWork({title:"新作品",typeId:type.id,creator:null,releaseYear:null,progressScale:{unit:"集",total:null}});
    const e=await store.startExperience(work.id);
    const r=await store.recordProgress(e.id,1);
    const c=await store.createCollection({name:"新清单",content:"{{work:"+work.id+"}}",archived:false});
    assert.ok(r);
    const ids=[type.id,work.id,e.id,r.id,c.id];
    for(const id of ids) assert.match(id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    assert.equal(new Set(ids).size,ids.length);
    assert.deepEqual(await store.getWork(work.id),work);
    assert.equal((await store.getWork("a"))?.id,"a");
});
