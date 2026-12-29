// Small real sync: 2-3 public repos, real GitHub API, real Tailwind CDN and fonts. No mocks.
const {webkit,chromium,devices}=require('playwright');const fs=require('fs'),http=require('http'),path=require('path');
fs.mkdirSync('shots',{recursive:true});const V11=fs.readFileSync(path.join(__dirname,'../index.html')),V10=fs.readFileSync(process.env.V10_HTML);
(async()=>{
 let html=V11;const srv=http.createServer((q,s)=>{s.setHeader('Content-Type','text/html; charset=utf-8');s.end(html)});await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+srv.address().port+'/';let bad=0;
 const run=async(eng,name,auth)=>{
  const b=await (eng==='webkit'?webkit:chromium).launch();const ctx=await b.newContext({...devices['iPhone 13'],deviceScaleFactor:2,...(eng==='chromium'?{defaultBrowserType:undefined}:{}),locale:'zh-TW',timezoneId:'Asia/Taipei',acceptDownloads:true});
  const p=await ctx.newPage(),err=[],bads=[],api=[];p.on('pageerror',e=>err.push(String(e)));p.on('requestfailed',r=>bads.push(r.url()+' '+r.failure()?.errorText));
  p.on('response',r=>{if(r.url().includes('api.github.com'))api.push(r.status()+' '+new URL(r.url()).pathname+' '+r.headers()['x-ratelimit-resource']+' '+r.headers()['x-ratelimit-remaining']);});
  if(auth) await p.route('https://api.github.com/**',async r=>{const res=await r.fetch({headers:{...r.request().headers(),authorization:'Bearer '+process.env.GH_READ}});await r.fulfill({response:res});});
  const S=f=>p.evaluate(f),idle=()=>p.waitForFunction(()=>!state.syncing&&!state.pendingAdds,null,{timeout:60000});
  const shot=n=>p.screenshot({path:`shots/${name}-${n}.jpg`,type:'jpeg',quality:72});
  const out={name};
  html=V10;await p.goto(url,{waitUntil:'networkidle'});
  await p.fill('#repoInput','openai/whisper');await p.click('#addForm [type=submit]');await p.waitForFunction(()=>state.repos[0]&&(state.repos[0].lastAttemptAt));await p.waitForTimeout(2500);
  out.v10=await S(()=>state.repos.map(r=>[r.fullName,r.stars.value,r.openIssues.value]));
  html=V11;await p.reload({waitUntil:'networkidle'});
  out.upgraded=await S(()=>[state.storageBlocked,state.repos.map(r=>[r.fullName,r.stars.value])]);
  await p.fill('#repoInput','suboren/reach-');await p.click('#addForm [type=submit]');await idle();
  await p.click('[data-act=track][data-repo="facebook/react"]');await idle();
  await p.click('#syncAllBtn');await idle();out.banner=await p.textContent('#banner');
  out.badge=await p.textContent('#rateLimitBadge');
  out.repos=await S(()=>state.repos.map(r=>({n:r.fullName,id:r.id,s:r.stars.value,f:r.forks.value,i:r.openIssues.value,pr:r.openPRs.value,rel:r.latestRelease.value?.tagName??r.latestRelease.status,ev:r.recentActivity.value?.length,src:['stars','openIssues','latestRelease','recentActivity'].map(k=>r[k].source).join()})));
  out.valid=await S(()=>validateBackup(JSON.parse(JSON.stringify(backupObject()))));
  out.jsHeaders=await S(async()=>{const r=await fetch('https://api.github.com/rate_limit');return ['x-ratelimit-remaining','x-ratelimit-resource','x-ratelimit-reset','retry-after'].map(h=>h+'='+r.headers.get(h));});
  out.kb=await S(()=>Math.round(localStorage['repopulse.v1.1.state'].length/1024));
  out.tailwind=await S(()=>getComputedStyle(document.getElementById('repoGrid')).display);
  for(const c of [0,1,2]) await p.locator('#repoGrid [data-act=compare]').nth(c).check().catch(()=>{});
  const wide=async t=>S(()=>document.documentElement.scrollWidth-innerWidth).then(x=>{(out.overflow??={})[t]=x});
  await S(()=>{scrollTo(0,0);document.getElementById('banner').innerHTML&&0});
  await shot('overview');await p.locator('#repoGrid').scrollIntoViewIfNeeded();await p.locator('#repoGrid article').first().screenshot({path:`shots/${name}-card.jpg`,type:'jpeg',quality:72});
  for(const t of ['overview','trends','compare','explore','notify','settings']){await p.click(`[data-tab="${t}"]`);await wide(t);await S(()=>scrollTo(0,0));await shot(t);}
  const [d]=await Promise.all([p.waitForEvent('download'),p.click('#exportJsonBtn')]);const bk=fs.readFileSync(await d.path(),'utf8');
  p.on('dialog',x=>x.type()==='confirm'&&x.message().includes('合併')?x.dismiss():x.accept());
  await p.click('#resetBtn');out.afterReset=await S(()=>state.repos.length);
  await p.setInputFiles('#importJsonInput',{name:'b.json',mimeType:'application/json',buffer:Buffer.from(bk)});await p.waitForFunction(()=>state.repos.length>0);
  out.restored=await S(b=>0,0)||await p.evaluate(b=>{const a=JSON.parse(b),c=JSON.parse(JSON.stringify(backupObject()));delete a.exportedAt;delete c.exportedAt;return JSON.stringify(a)===JSON.stringify(c)},bk);
  await p.click('[data-tab=overview]');await p.click('[data-act=detail]');await p.waitForTimeout(400);await shot('detail');await p.click('#closeDrawerBtn');
  await p.click('#themeBtn');await S(()=>scrollTo(0,0));await shot('dark');
  if(auth){await p.click('[data-tab=explore]');await p.click('#exploreBtn');await p.waitForTimeout(3000);out.explore=(await p.textContent('#exploreResult')).slice(0,120);await shot('explore-result');}
  out.errors=err;out.failedRequests=bads;out.api=api;console.log(JSON.stringify(out,null,1));
  if(err.length||out.valid||!out.restored||out.upgraded[0]) bad++;await b.close();
 };
 for(const a of [['webkit','iphone',false],['webkit','iphone-token',true],['chromium','android',true]]) try{await run(...a)}catch(e){bad++;console.log('LIVE FAIL',a.join(),e.message.slice(0,600))}
 srv.close();process.exit(bad?1:0);
})();
