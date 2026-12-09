// Standalone benchmark route for the existing demo Worker.
// Only synthetic files in annouimo-web/gallery-storage are writable.
const REPO = 'annouimo-web/gallery-storage';
const BRANCH = 'main';
const KEY_HASH = 'a5cd893b0ff69d2eea4dd2e524388687a1de27b636be5019082b834a5c9def37';
const BASE = '/github-benchmark/';
const headers = {'cache-control':'no-store','x-robots-tag':'noindex','x-content-type-options':'nosniff'};
const json = (data,status=200) => Response.json(data,{status,headers});
const SHA = /^[0-9a-f]{40}$/;
const elapsed = t => Math.round(performance.now()-t);
async function authorized(request) {
  const key=request.headers.get('x-benchmark-key')||'';
  if(key.length>100)return false;
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key))),b=>b.toString(16).padStart(2,'0')).join('');
  return hash===KEY_HASH;
}
async function github(env,path,body,method='POST') {
  const r=await fetch('https://api.github.com'+path,{
    method,redirect:'manual',
    headers:{authorization:'Bearer '+env.GITHUB_TOKEN,'user-agent':'gallery-storage-benchmark',accept:'application/vnd.github+json','x-github-api-version':'2022-11-28','content-type':'application/json'},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
    signal:AbortSignal.timeout(20000)
  });
  if(r.status>=300&&r.status<400){const e=new Error('Unexpected GitHub redirect: '+r.status);e.status=r.status;throw e;}
  let value;
  try{value=await r.json();}catch{const e=new Error('GitHub returned non-JSON response: '+r.status);e.status=r.status;throw e;}
  if(!r.ok||value.errors?.length){
    const e=new Error((value.message||value.errors?.[0]?.message||'GitHub error').slice(0,300));
    e.status=r.status;e.retryAfter=r.headers.get('retry-after');throw e;
  }
  return value;
}
const graphql=(env,query,variables)=>github(env,'/graphql',{query,variables});
async function head(env) {
  const r=await graphql(env,'query { repository(owner:"annouimo-web",name:"gallery-storage"){ref(qualifiedName:"refs/heads/main"){target{oid}}}}',{});
  const oid=r.data?.repository?.ref?.target?.oid;
  if(!SHA.test(oid||''))throw Error('Missing branch HEAD');
  return oid;
}
async function blob(env) {
  const r=await github(env,'/repos/'+REPO+'/contents/benchmark-data/rest.json?ref='+BRANCH,undefined,'GET');
  if(!SHA.test(r.sha||''))throw Error('Missing file SHA');
  return r.sha;
}
function payload(id,seq,size) {
  const prefix=JSON.stringify({id,seq,padding:''});
  return prefix.slice(0,-2)+'x'.repeat(Math.max(0,size-prefix.length-1))+'"}\n';
}
async function commit(env,method,scenario,version,timing) {
  const id=crypto.randomUUID();
  timing.operationId=id;
  const t0=performance.now();
  if(method==='rest-fresh'||method==='graphql-fresh'){
    const t=performance.now();
    try{version=method==='rest-fresh'?await blob(env):await head(env);}
    finally{timing.readMs=elapsed(t);}
  }
  if(!SHA.test(version||''))throw Error('Missing or invalid version; prepare again');
  const sizes={small:[2048],two:[5120,5120],large:[102400],bulk:Array(60).fill(1707)};
  const files=sizes[scenario].map((size,i)=>({
    path:method.startsWith('rest')?'benchmark-data/rest.json':'benchmark-data/'+scenario+'/'+i+'.json',
    contents:btoa(payload(id,i,size))
  }));
  timing.files=files.length;
  timing.bytes=sizes[scenario].reduce((a,b)=>a+b,0);
  timing.payloadMs=elapsed(t0)-timing.readMs;
  const t=performance.now();
  try{
    if(method.startsWith('rest')){
      const r=await github(env,'/repos/'+REPO+'/contents/benchmark-data/rest.json',{message:'benchmark '+id,content:files[0].contents,sha:version,branch:BRANCH},'PUT');
      return {version:r.content.sha,commit:r.commit.sha};
    }
    const r=await graphql(env,
      'mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}',
      {input:{branch:{repositoryNameWithOwner:REPO,branchName:BRANCH},expectedHeadOid:version,message:{headline:'benchmark '+id},fileChanges:{additions:files}}});
    const oid=r.data?.createCommitOnBranch?.commit?.oid;
    if(!SHA.test(oid||''))throw Error('Missing commit OID; outcome uncertain');
    return {version:oid,commit:oid};
  }finally{timing.writeMs=elapsed(t);}
}
const HTML = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GitHub 写入性能实验</title><style>'+
':root{color-scheme:light dark;font:15px/1.5 system-ui,sans-serif}body{max-width:900px;margin:32px auto;padding:0 18px}h1{font-size:24px}h2{font-size:17px}label{display:block;margin:12px 0 4px}input,select,button{font:inherit;padding:7px;max-width:100%}button{margin:12px 8px 12px 0;cursor:pointer}small,p{opacity:.8}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:12px;margin:16px 0}.stats div{border-top:1px solid #8886;padding:10px 0}.stats strong{display:block;font-size:22px;font-variant-numeric:tabular-nums}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;white-space:nowrap;font-size:13px}td,th{border-bottom:1px solid #8885;padding:6px;text-align:right}td:first-child,th:first-child{text-align:left}td:last-child{text-align:left;white-space:normal}#status{white-space:pre-wrap}'+
'</style></head><body><h1>GitHub 写入性能实验</h1><p>Cloudflare demo → GitHub gallery-storage。仅写入模拟数据。所有请求顺序执行，每次间隔 1.2 秒。停止时等待正在进行的请求结束。</p>'+
'<label for="key">临时测试口令</label><input id="key" type="password" autocomplete="off" placeholder="输入口令">'+
'<label for="method">写入路径</label><select id="method"><option value="rest-known">REST · 已知文件 SHA</option><option value="rest-fresh">REST · 读取 SHA 后写入</option><option value="graphql-known">GraphQL · 已知 HEAD</option><option value="graphql-fresh">GraphQL · 查询 HEAD 后写入</option></select>'+
'<label for="scenario">数据规模</label><select id="scenario"><option value="small">1 文件 · 2 KB</option><option value="two">2 文件 · 10 KB</option><option value="large">1 文件 · 100 KB</option><option value="bulk">60 文件 · 约 100 KB</option></select>'+
'<label for="count">次数</label><select id="count"><option>1</option><option>10</option><option selected>30</option></select><br><button id="start">开始测试</button><button id="stop" disabled>停止</button><button id="download" disabled>导出 JSON</button>'+
'<p id="status" role="status">尚未测试。</p><div class="stats" id="stats"></div><div class="scroll"><table><thead><tr><th>#</th><th>浏览器总耗时</th><th>Worker 总耗时</th><th>读取</th><th>提交</th><th>结果</th></tr></thead><tbody id="rows"></tbody></table></div>'+
'<script>('+client.toString()+')()</script></body></html>';
function client(){
  const $=id=>document.getElementById(id);
  let results=[],run=null,stop=false,running=false;
  const updateScenario=()=>{
    const rest=$('method').value.startsWith('rest');
    for(const o of $('scenario').options)o.disabled=rest&&['two','bulk'].includes(o.value);
    if($('scenario').selectedOptions[0].disabled)$('scenario').value='small';
  };
  $('method').onchange=updateScenario;updateScenario();
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  async function api(route,data){
    const start=performance.now();
    const response=await fetch(route,{method:'POST',headers:{'content-type':'application/json','x-benchmark-key':$('key').value},body:JSON.stringify(data),cache:'no-store'});
    const body=await response.json();
    return {...body,httpStatus:response.status,browserMs:Math.round(performance.now()-start)};
  }
  function render(){
    const ok=results.filter(r=>r.ok),sorted=ok.map(r=>r.browserMs).sort((a,b)=>a-b);
    const p=q=>sorted.length?sorted[Math.max(0,Math.ceil(sorted.length*q)-1)]+' ms':'—';
    $('stats').replaceChildren(...[['成功',ok.length+'/'+results.length],['P50',p(.5)],['P95',p(.95)],['最大',p(1)]].map(([k,v])=>{
      const d=document.createElement('div'),s=document.createElement('strong');s.textContent=v;d.append(k,s);return d;
    }));
    const r=results.at(-1);if(!r)return;
    const tr=document.createElement('tr');
    for(const v of [results.length,r.browserMs,r.totalMs??'—',r.readMs??'—',r.writeMs??'—',r.ok?r.commit.slice(0,8):r.error||'失败']){
      const td=document.createElement('td');td.textContent=v;tr.append(td);
    }
    $('rows').append(tr);
  }
  $('start').onclick=async()=>{
    if(running)return;
    if(!$('key').value){$('status').textContent='请输入测试口令';return;}
    const method=$('method').value,scenario=$('scenario').value,count=Number($('count').value);
    results=[];run={method,scenario,count,startedAt:new Date().toISOString(),prepare:null};stop=false;running=true;
    $('rows').replaceChildren();$('stats').replaceChildren();$('start').disabled=true;$('stop').disabled=false;$('download').disabled=true;
    for(const id of ['method','scenario','count','key'])$(id).disabled=true;
    try{
      let version=null;
      if(method.endsWith('known')){
        $('status').textContent='预先获取版本（单独计时，不计入样本）…';
        const prep=await api('prepare',{method});run.prepare=prep;
        if(!prep.ok)throw Error(prep.error||'准备失败');
        version=prep.version;
      }
      for(let i=0;i<count&&!stop;i++){
        $('status').textContent='测试 '+(i+1)+' / '+count+'…';
        let r,t=performance.now();
        try{r=await api('write',{method,scenario,version});}
        catch(e){r={ok:false,error:'网络中断，提交结果未知：'+e.message,browserMs:Math.round(performance.now()-t)};}
        results.push(r);render();
        if(!r.ok){$('status').textContent='已停止：'+r.error+'。检查仓库后再启动新测试。';break;}
        version=r.version;
        if(i+1<count&&!stop)await delay(1200);
      }
      if(results.every(r=>r.ok))$('status').textContent=(stop?'已停止':'已完成')+'：'+results.length+' 次。';
    }catch(e){$('status').textContent='无法开始：'+e.message;}
    finally{running=false;$('start').disabled=false;$('stop').disabled=true;$('download').disabled=false;for(const id of ['method','scenario','count','key'])$(id).disabled=false;updateScenario();}
  };
  $('stop').onclick=()=>{stop=true;$('status').textContent='正在停止…';};
  $('download').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify({run,results},null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='gallery-benchmark-'+Date.now()+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
}
export async function benchmark(request,env) {
  const url=new URL(request.url);
  if(url.pathname==='/github-benchmark')return Response.redirect(url.origin+BASE,302);
  if(url.pathname===BASE&&request.method==='GET')return new Response(HTML,{headers:{...headers,'content-type':'text/html; charset=utf-8','content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"}});
  if(![BASE+'prepare',BASE+'write'].includes(url.pathname)||request.method!=='POST')return json({ok:false,error:'Not found'},404);
  if(!(await authorized(request)))return json({ok:false,error:'测试口令错误'},401);
  if(request.headers.get('origin')!==url.origin)return json({ok:false,error:'Origin mismatch'},403);
  if(!env.GITHUB_TOKEN)return json({ok:false,error:'GITHUB_TOKEN is not configured'},503);
  const timing={readMs:0,writeMs:0},start=performance.now();
  try{
    const raw=await request.text();if(raw.length>1024)return json({ok:false,error:'Request too large'},413);
    const {method,scenario,version}=JSON.parse(raw);
    if(!['rest-known','rest-fresh','graphql-known','graphql-fresh'].includes(method))throw Error('Invalid method');
    if(url.pathname.endsWith('/prepare')){
      if(!method.endsWith('known'))throw Error('Invalid prepare method');
      const v=method.startsWith('rest')?await blob(env):await head(env);
      return json({ok:true,version:v,totalMs:elapsed(start)});
    }
    if(!['small','two','large','bulk'].includes(scenario)||(method.startsWith('rest')&&!['small','large'].includes(scenario)))throw Error('Invalid scenario');
    const r=await commit(env,method,scenario,version,timing);
    return json({ok:true,...r,...timing,totalMs:elapsed(start)});
  }catch(e){
    return json({ok:false,error:String(e.message||e).slice(0,300),githubStatus:e.status??null,retryAfter:e.retryAfter??null,...timing,totalMs:elapsed(start)},502);
  }
}
