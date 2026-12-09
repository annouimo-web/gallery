import { test } from "node:test";
import assert from "node:assert/strict";
import type { Work, Experience } from "./model.ts";
import { startExperience } from "./state.ts";
const work: Work = {id:"a",title:"作品",typeId:"book",creator:null,releaseYear:null,progressScale:{unit:"章",total:15}};
test("开始自动加入首页，再次开始保留旧经历和首页顺序，不重复加入",()=>{
    const first=startExperience(work,[],{workIds:["b"]},"e1","2026-12-09");
    assert.deepEqual(first,{experience:{id:"e1",workId:"a",startedAt:"2026-12-09",completed:false,completedAt:null},home:{workIds:["b","a"]}});
    assert.throws(()=>startExperience(work,[first.experience],first.home,"e2","2026-12-10"),/未完成/);
    const completed: Experience={...first.experience,completed:true,completedAt:"2026-12-10"};
    const next=startExperience(work,[completed],{workIds:["a","b"]},"e2","2026-12-11");
    assert.deepEqual(next.home.workIds,["a","b"]);
    assert.equal(next.experience.completedAt,null);
    assert.equal(completed.completedAt,"2026-12-10");
    assert.deepEqual(startExperience(work,[completed],{workIds:["b"]},"e2","2026-12-11").home.workIds,["b","a"]);
});
test("没有计量方式也可以开始",()=>{
    assert.equal(startExperience({...work,progressScale:null},[],{workIds:[]},"e1","2026-12-09").experience.workId,"a");
});

test("完成日期未知仍允许再次开始",()=>{
    const old: Experience={id:"old",workId:"a",startedAt:null,completed:true,completedAt:null};
    assert.equal(startExperience(work,[old],{workIds:[]},"new","2026-12-09").experience.completed,false);
});
