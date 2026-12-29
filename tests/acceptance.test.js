// V1.1 驗收測試：在真實瀏覽器中操作畫面，GitHub 回應為模擬資料。
// 需要 Playwright 和網路（載入 Tailwind CDN；離線時用 TAILWIND_CSS 指定編好的 CSS）。
// BROWSER=chromium|webkit，V10_HTML 可指定 V1.0 的 index.html 來測真正的升級流程。
const pw=require('playwright');
const http=require('http'),fs=require('fs'),path=require('path'),assert=require('assert/strict');
const v11=fs.readFileSync(path.join(__dirname,'../index.html'));
const v10=process.env.V10_HTML?fs.readFileSync(process.env.V10_HTML):null;
const DAY=86400000, iso=ms=>new Date(ms).toISOString();
let page,ctx,origin,html=v11,errors=[],pass=0,failed=0;
let gh; // 模擬的 GitHub
const freshGh=()=>({repos:{},alias:{},calls:[],delay:0,searchFail:false,releaseFail:false,status:null,headers:{},message:''});
function addGh(id,name,over={}){gh.repos[name.toLowerCase()]={id,name,stars:100,forks:10,issues:12,prs:5,release:null,archived:false,...over};}
function find(name){name=name.toLowerCase();return gh.repos[gh.alias[name]||name];}
async function route(r){
 const u=new URL(r.request().url());
 if(u.origin===origin) return r.continue();
 if(u.hostname==='cdn.tailwindcss.com') return process.env.TAILWIND_CSS // 沒指定就載入真正的 CDN
  ? r.fulfill({contentType:'application/javascript',body:'window.tailwind={};const st=document.createElement("style");st.textContent='+JSON.stringify(fs.readFileSync(process.env.TAILWIND_CSS,'utf8'))+';document.head.append(st)'}) : r.continue();
 if(u.hostname!=='api.github.com') return r.abort();
 gh.calls.push(u.pathname);
 if(gh.delay) await new Promise(x=>setTimeout(x,gh.delay));
 const send=(status,body)=>r.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*','access-control-expose-headers':'*, x-ratelimit-remaining, x-ratelimit-limit, x-ratelimit-reset, x-ratelimit-resource, retry-after','x-ratelimit-remaining':'50','x-ratelimit-limit':'60','x-ratelimit-resource':'core','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+1800),...gh.headers},body:JSON.stringify(body)}).catch(()=>{});
 if(gh.status) return send(gh.status,{message:gh.message});
 if(u.pathname==='/search/issues'){
  const g=find(u.searchParams.get('q').match(/repo:(\S+)/)[1]);
  return gh.searchFail?send(503,{}):send(200,{incomplete_results:false,total_count:g?g.prs:0});
 }
 const m=u.pathname.match(/^\/repos\/([^/]+\/[^/]+)(\/.*)?$/), g=m&&find(m[1]);
 if(!g) return send(404,{message:'Not Found'});
 if(m[2]==='/releases/latest') return gh.releaseFail?send(503,{}):g.release?send(200,{tag_name:g.release,name:g.release,published_at:'2026-12-15T00:00:00Z',html_url:'https://github.com/'+g.name+'/releases/tag/'+g.release,body:'notes'}):send(404,{});
 if(m[2]==='/events') return send(200,[]);
 return send(200,{id:g.id,full_name:g.name,description:'sample',language:'JavaScript',html_url:'https://github.com/'+g.name,license:{spdx_id:'MIT'},archived:g.archived,pushed_at:iso(Date.now()-DAY),created_at:'2020-01-01T00:00:00Z',stargazers_count:g.stars,forks_count:g.forks,open_issues_count:g.issues});
}
const idle=()=>page.waitForFunction(()=>!state.syncing&&!state.pendingAdds);
const open=async()=>{await page.goto(origin+'/');};
const tab=n=>page.click(`[data-tab="${n}"]`);
async function add(name){await tab('overview');await page.fill('#repoInput',name);await page.click('#addForm [type=submit]');await idle();}
async function sync(){await page.click('#syncAllBtn');await idle();}
const S=fn=>page.evaluate(fn);
const valid=()=>S(()=>validateBackup(JSON.parse(JSON.stringify(backupObject()))));
const banner=()=>page.textContent('#banner');
async function exportJson(){await tab('settings');const [d]=await Promise.all([page.waitForEvent('download'),page.click('#exportJsonBtn')]);return fs.readFileSync(await d.path(),'utf8');}
async function importJson(text,answers){ // answers：依序回答 confirm
 await tab('settings');const q=[...answers];const h=d=>q.length?(q.shift()?d.accept():d.dismiss()):d.dismiss();
 page.on('dialog',h);
 await page.setInputFiles('#importJsonInput',{name:'b.json',mimeType:'application/json',buffer:Buffer.from(text)});
 await page.waitForTimeout(150);page.off('dialog',h);
}
const accept=async fn=>{const h=d=>d.accept();page.on('dialog',h);await fn();page.off('dialog',h);};
const tests=[];const test=(n,f)=>tests.push([n,f]);

// ---- 升級舊資料 ----
const legacy=(o)=>page.addInitScript(o=>{if(!sessionStorage.seeded){sessionStorage.seeded='1';for(const k in o)localStorage.setItem(k,typeof o[k]==='string'?o[k]:JSON.stringify(o[k]));}},o);
const M=(v,s='live',t=iso(Date.now()-DAY))=>({value:v,source:s,status:'ok',fetchedAt:t,error:null});
const R=(id,name,over={})=>({id,fullName:name,description:null,language:'JavaScript',license:'MIT',htmlUrl:'https://github.com/'+name,pushedAt:iso(Date.now()-DAY),createdAt:'2020-01-01T00:00:00Z',lastAttemptAt:iso(Date.now()-DAY),lastSuccessfulSyncAt:iso(Date.now()-DAY),pinned:false,favorite:false,archived:false,isDemo:false,tags:[],workspaceIds:[],stars:M(100),forks:M(10),openIssues:M(7),openPRs:M(5),latestRelease:{...M(null),status:'not_applicable'},recentActivity:M([]),...over});
test('升級：V1.0 更名留下的重複專案會合併，不會鎖住整份清單',async()=>{
 await legacy({'repopulse.v1.repos':[R(1,'a/old',{pinned:true,tags:['x'],lastSuccessfulSyncAt:iso(Date.now()-9*DAY)}),R(1,'a/new',{tags:['y'],stars:M(150)}),R(2,'c/d')],
  'repopulse.v1.snapshots':[{repositoryId:'a/old',capturedAt:iso(Date.now()-9*DAY),stars:90,forks:1,openIssues:1,openPRs:1,source:'live'}]});
 await open();
 const s=await S(()=>({blocked:state.storageBlocked,repos:state.repos.map(r=>[r.fullName,r.pinned,r.tags,r.stars.value]),snaps:state.snapshots.map(s=>s.repositoryId)}));
 assert.equal(s.blocked,false);assert.deepEqual(s.repos,[['a/new',true,['y','x'],150],['c/d',false,[],100]]);assert.deepEqual(s.snaps,['a/new']);
 assert.equal(await valid(),null);
});
test('升級：少數壞掉的舊資料略過並提示，其餘照常帶入，舊資料原封不動',async()=>{
 const old={'repopulse.v1.repos':JSON.stringify([R(1,'a/b'),{fullName:'bad'},R(3,'e/f',{stars:{value:-5,source:'live',status:'ok'}})]),
  'repopulse.v1.snapshots':JSON.stringify([{repositoryId:'a/b',capturedAt:'壞',stars:1,source:'live'},{repositoryId:'a/b',capturedAt:iso(Date.now()-DAY),stars:90,source:'live'}]),
  'repopulse.v1.workspaces':JSON.stringify([{id:'w1',name:'研究'},{id:'w2'}]),'repopulse.v1.notifications':'{壞掉','repopulse.v1.prefs':JSON.stringify({sort:'stars',autoSyncMin:7})};
 await legacy(old);await open();
 const s=await S(()=>({b:state.storageBlocked,r:state.repos.map(r=>r.fullName),n:state.snapshots.length,w:state.workspaces.length,p:[state.prefs.sort,state.prefs.autoSyncMin]}));
 assert.deepEqual(s,{b:false,r:['a/b','e/f'],n:1,w:1,p:['stars',30]});
 assert.match(await banner(),/舊資料/);
 await page.click('[data-act=pin]');
 for(const k in old) assert.equal(await page.evaluate(k=>localStorage.getItem(k),k),old[k]);
 await page.reload();assert.equal(await S(()=>state.repos.length),2);assert.equal(await valid(),null);
});
test('升級：舊清單本身損毀時停止，不當成空清單',async()=>{
 await legacy({'repopulse.v1.repos':'{壞掉'});await open();
 assert.equal(await S(()=>state.storageBlocked),true);assert.match(await page.textContent('#storageWarning'),/停止覆寫/);
 assert.equal(await S(()=>localStorage.getItem('repopulse.v1.1.state')),null);
});
if(v10) test('升級：真的用 V1.0 操作（新增、標籤、更名、備份）再換成 V1.1',async()=>{
 addGh(1,'a/b',{release:'v1'});addGh(2,'c/d');html=v10;await open();
 await add('a/b');await add('c/d');await page.click('#loadDemoBtn');
 await page.click('[data-act=pin][data-repo="a/b"]');await page.click('[data-act=fav][data-repo="c/d"]');
 await tab('settings');await page.fill('#workspaceName','研究');await page.click('#workspaceForm button');
 await tab('overview');await page.click('[data-act=detail][data-repo="a/b"]');await page.fill('#tagInput','ai, 醫學');await page.press('#tagInput','Tab');await page.check('[data-act=ws-toggle]');await page.click('#closeDrawerBtn');
 gh.repos['a/new']={...gh.repos['a/b'],name:'a/new',stars:120};delete gh.repos['a/b'];gh.alias['a/b']='a/new';
 await sync();
 const dump=()=>S(()=>Object.fromEntries(Object.keys(localStorage).filter(k=>!k.includes('v1.1')).map(k=>[k,localStorage[k]])));
 const before=await dump(), backup=await exportJson();
 assert.equal(JSON.parse(backup).repos.filter(r=>r.id===1).length,2,'V1.0 應留下重複');
 html=v11;await page.reload();
 const s=await S(()=>({b:state.storageBlocked,r:state.repos.filter(r=>!r.isDemo).map(r=>[r.fullName,r.pinned,r.favorite,r.tags.join(),r.workspaceIds.length]),demo:state.repos.filter(r=>r.isDemo).length,w:state.workspaces.map(w=>w.name)}));
 assert.deepEqual(s,{b:false,r:[['a/new',true,false,'ai,醫學',1],['c/d',false,true,'',0]],demo:3,w:['研究']});
 await sync();assert.match(await banner(),/完整成功 2、部分成功 0、失敗 0/);
 assert.deepEqual(await dump(),before,'V1.0 的資料必須原封不動');
 html=v10;await page.reload();assert.equal(await S(()=>state.repos.filter(r=>!r.isDemo).length),3,'退回 V1.0 仍讀得到舊資料');
});
// ---- 12 項修正，從畫面驗收 ----
test('BUG-01 成長：基準太舊顯示資料不足，合理基準算對',async()=>{
 const now=Date.now(),sn=(n,d,st)=>({repositoryId:n,capturedAt:iso(now-d*DAY),stars:st,forks:1,source:'live'});
 await legacy({'repopulse.v1.repos':[R(1,'a/b',{stars:M(200,'live',iso(now))}),R(2,'c/d',{stars:M(500,'live',iso(now))})],'repopulse.v1.snapshots':[sn('a/b',1.2,190),sn('a/b',7.5,100),sn('a/b',30.5,50),sn('c/d',20,1)]});
 await open();await tab('trends');
 const rows=await S(()=>[...document.querySelectorAll('#trendTable tbody tr')].map(r=>[...r.cells].map(c=>c.textContent)));
 assert.deepEqual(rows,[['a/b','+10 (5.3%)','+100 (100.0%)','+150 (300.0%)'],['c/d','資料不足','資料不足','資料不足']]);
});
test('BUG-02/12 部分同步：畫面標快取，歷史不寫入舊值，結果寫部分成功',async()=>{
 addGh(1,'a/b');await open();await add('a/b');gh.searchFail=true;await sync();
 assert.match(await banner(),/完整成功 0、部分成功 1、失敗 0、未執行 0/);
 assert.deepEqual(await S(()=>[state.repos[0].openIssues.source,state.repos[0].openIssues.value,state.snapshots[0].openIssues,state.snapshots[0].stars]),['cache',7,null,100]);
});
test('BUG-03 壞備份被拒絕，現有資料不變；同一個檔案可以再選一次',async()=>{
 addGh(1,'a/b');await open();await add('a/b');const before=await S(()=>JSON.stringify(state.repos));
 for(const bad of ['{"schemaVersion":2,"repos":[{"fullName":"a/b"}]}','不是 JSON',JSON.stringify({schemaVersion:2,repos:[R(5,'x/y'),R(5,'x/z')]})]){
  await importJson(bad,[]);assert.match(await banner(),/匯入失敗/);
  assert.equal(await S(()=>JSON.stringify(state.repos)),before);
  assert.equal(await S(()=>document.getElementById('importJsonInput').value),'','檔案欄位要清空');
 }
});
test('BUG-04 同步中移除、重設、關 API，專案都不會復活也不發通知',async()=>{
 addGh(1,'a/b');addGh(2,'c/d');await open();await add('a/b');await add('c/d');
 gh.repos['a/b'].release='v9';gh.delay=120;
 await accept(async()=>{await page.click('#syncAllBtn');await page.waitForTimeout(50);await page.click('[data-act=remove][data-repo="a/b"]');});await idle();
 assert.deepEqual(await S(()=>[state.repos.map(r=>r.fullName),state.notifications.length]),[['c/d'],0]);
 await page.click('#syncAllBtn');await page.waitForTimeout(50);const n=gh.calls.length;await page.click('#apiToggleBtn');await idle();
 assert.ok(gh.calls.length-n<=1,'關 API 後不再送新請求');
 await page.click('#apiToggleBtn');await tab('settings');await accept(async()=>{await page.click('#syncAllBtn');await page.waitForTimeout(50);await page.click('#resetBtn');});await idle();
 assert.equal(await S(()=>state.repos.length),0);await page.reload();assert.equal(await S(()=>state.repos.length),0);
});
test('BUG-05 限流：尊重 GitHub 要求的時間並停止請求，一般 403 不算限流',async()=>{
 addGh(1,'a/b');await open();await add('a/b');
 gh.status=403;gh.message='Forbidden';await sync();assert.equal(await S(()=>state.backoffUntil),0);
 gh.headers={'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(Date.now()/1000)+7200)};await sync();
 const left=await S(()=>state.backoffUntil-Date.now());assert.ok(left>7100000&&left<7300000,String(left));
 const n=gh.calls.length;await sync();assert.equal(gh.calls.length,n);assert.match(await banner(),/未執行 1（API 限流退避中）/);
 assert.match(await page.textContent('#rateLimitBadge'),/core/);
});
test('BUG-06 儲存空間滿：顯示不會被蓋掉的警告，空出來後恢復',async()=>{
 addGh(1,'a/b');await open();await add('a/b');
 await S(()=>{window.__s=Storage.prototype.setItem;Storage.prototype.setItem=()=>{throw Error('Quota')};});
 await sync();assert.match(await page.textContent('#storageWarning'),/儲存失敗/);assert.match(await banner(),/完整成功 1/);
 await S(()=>{Storage.prototype.setItem=window.__s;});await page.click('[data-act=pin]');assert.equal(await page.textContent('#storageWarning'),'');
});
test('BUG-08 出現第一個 Release 只通知一次',async()=>{
 addGh(1,'a/b');await open();await add('a/b');gh.repos['a/b'].release='v1';await sync();await sync();
 assert.deepEqual(await S(()=>state.notifications.map(n=>n.body)),['版本 v1']);
 await tab('notify');assert.match(await page.textContent('#notifyList'),/新 Release：a\/b/);
});
test('BUG-08 新增時沒讀到 Release，之後讀到舊版不算新 Release',async()=>{
 addGh(1,'a/b',{release:'v1'});addGh(2,'c/d',{release:'v5'});await open();
 gh.releaseFail=true;await add('a/b');gh.releaseFail=false;gh.status=500;await add('c/d');gh.status=null;
 await sync();assert.deepEqual(await S(()=>state.notifications.map(n=>n.title)),[]);
 gh.repos['a/b'].release='v2';await sync();assert.deepEqual(await S(()=>state.notifications.map(n=>n.body)),['版本 v2']);
});
test('BUG-08 確認沒有 Release 後連續同步失敗，第一個 Release 仍會通知',async()=>{
 addGh(1,'a/b');await open();await add('a/b');gh.status=500;await sync();await sync();gh.status=null;gh.releaseFail=true;await sync();gh.releaseFail=false;
 gh.repos['a/b'].release='v1';await sync();assert.deepEqual(await S(()=>state.notifications.map(n=>n.body)),['版本 v1']);assert.equal(await valid(),null);
});
test('BUG-09 健康分：資料不到一半不給分，授權不算文件品質',async()=>{
 addGh(1,'a/b',{release:'v1'});await open();await add('a/b');
 assert.match(await page.textContent('#repoGrid'),/健康分：資料不足/);await page.click('[data-act=detail]');
 assert.match(await page.textContent('#drawerBody'),/文件品質（尚未採集）（權重 10%）：無資料/);
});
test('BUG-10 更名：歷史、標籤、置頂保留，加入舊名不會重複',async()=>{
 addGh(1,'a/b');await open();await add('a/b');await page.click('[data-act=pin]');
 gh.repos['a/new']={...gh.repos['a/b'],name:'a/new'};delete gh.repos['a/b'];gh.alias['a/b']='a/new';
 await sync();await add('a/b');
 assert.deepEqual(await S(()=>[state.repos.map(r=>[r.fullName,r.pinned]),state.snapshots.map(s=>s.repositoryId)]),[[['a/new',true]],['a/new']]);
});
test('BUG-11 備份來回：匯出、重設、取代匯入後完全一致',async()=>{
 addGh(1,'a/b',{release:'v1'});addGh(2,'c/d');await open();await add('a/b');await add('c/d');
 await tab('settings');await page.fill('#workspaceName','研究');await page.click('#workspaceForm button');await page.selectOption('#autoSyncSelect','60');
 gh.repos['a/b'].release='v2';await sync();await tab('overview');await page.selectOption('#sortSelect','name');await page.click('[data-act=fav]');
 const pick=t=>{const o=JSON.parse(t);delete o.exportedAt;return o;};const a=await exportJson();
 await accept(()=>page.click('#resetBtn'));await page.selectOption('#autoSyncSelect','0');
 await importJson(a,[false,true]);assert.match(await banner(),/匯入完成/);
 assert.deepEqual(pick(await exportJson()),pick(a));
 await page.reload();assert.deepEqual(pick(await exportJson()),pick(a));
 assert.equal(await page.inputValue('#autoSyncSelect'),'60');assert.equal(await page.inputValue('#sortSelect'),'name');
});
test('合併匯入舊備份：不會用舊數字蓋掉較新的數字，示範不會蓋掉真實專案',async()=>{
 addGh(1,'a/b');addGh(2,'facebook/react',{stars:777});await open();await add('a/b');const old=JSON.parse(await exportJson());
 await page.waitForTimeout(20);gh.repos['a/b'].stars=150;await sync();await add('facebook/react');
 old.repos.push(await S(()=>demoRepos()[0]));old.repos[0].tags=['舊標籤'];
 await importJson(JSON.stringify(old),[true]);assert.match(await banner(),/匯入完成/);
 assert.deepEqual(await S(()=>state.repos.map(r=>[r.fullName,r.stars.value,r.isDemo])),[['a/b',150,false],['facebook/react',777,false]]);
 assert.equal(await valid(),null);
});
test('開著詳情時同步：標籤存得進去，關掉後不會自己彈回來',async()=>{
 addGh(1,'a/b');await open();await add('a/b');await page.click('[data-act=detail]');
 await S(()=>syncRepos(state.repos,'自動同步'));await page.fill('#tagInput','ai');await page.press('#tagInput','Tab');
 assert.deepEqual(await S(()=>state.repos[0].tags),['ai']);
 gh.delay=80;assert.equal(await page.isVisible('#drawerPanel'),true);await page.click('#drawerSyncBtn');await page.click('#closeDrawerBtn');await idle();await page.waitForTimeout(50);
 assert.equal(await page.isVisible('#drawerPanel'),false);
});
test('六個分頁、比較、CSV 都能用，內容不會被當成程式執行',async()=>{
 addGh(1,'a/b',{release:'<img src=x onerror=window.__x=1>'});addGh(2,'c/d');await open();await add('a/b');await add('c/d');
 await page.locator('#repoGrid [data-act=compare]').nth(0).check();await page.locator('#repoGrid [data-act=compare]').nth(1).check();
 await tab('compare');assert.equal(await page.locator('#compareResult thead th').count(),3);
 for(const [t,b] of [['compare','#exportCompareBtn'],['settings','#exportCsvBtn'],['settings','#exportHistoryBtn']]){await tab(t);const [d]=await Promise.all([page.waitForEvent('download'),page.click(b)]);const x=fs.readFileSync(await d.path(),'utf8');assert.ok(x.startsWith('\uFEFF')&&x.includes('a/b'));}
 for(const t of ['overview','trends','compare','explore','notify','settings']){await tab(t);assert.ok(await page.isVisible('#tab-'+t));}
 assert.equal(await S(()=>window.__x),undefined);
});

(async()=>{
 const server=http.createServer((q,s)=>{s.setHeader('Content-Type','text/html; charset=utf-8');s.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));origin='http://127.0.0.1:'+server.address().port;
 const name=process.env.BROWSER||'chromium';
 const browser=await pw[name].launch({executablePath:process.env.CHROMIUM_PATH||undefined,args:name==='chromium'?['--no-sandbox']:[]});
 const only=process.env.ONLY,[si,sn]=(process.env.SHARD||'0/1').split('/').map(Number); // SHARD=0/4 可分段同時跑
 for(const [i,[n,f]] of tests.entries()){
  if((only&&!n.includes(only))||i%sn!==si) continue;
  gh=freshGh();html=v11;errors=[];
  ctx=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});page=await ctx.newPage();page.setDefaultTimeout(8000);
  page.on('pageerror',e=>errors.push(String(e)));await page.route('**/*',route);
  try{await f();assert.deepEqual(errors,[],'畫面有未處理的錯誤');pass++;console.log('PASS '+n);}
  catch(e){failed++;console.log('FAIL '+n+'\n     '+String(e.message).split('\n').slice(0,14).join('\n     '));}
  await ctx.close();
 }
 await browser.close();server.close();
 console.log(`\n${name}：${pass} 通過，${failed} 失敗（手機尺寸 390x844，GitHub 回應為模擬）`);process.exit(failed?1:0);
})();
