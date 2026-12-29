// Offline browser regression; requires Playwright and installed Chromium.
// npm install --no-save playwright; npx playwright install chromium (or CHROMIUM_PATH)
const {chromium}=require('playwright');
const http=require('http'),fs=require('fs'),path=require('path'),assert=require('assert/strict');
(async()=>{
 const html=fs.readFileSync(path.join(__dirname,'../index.html'));
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||undefined,args:['--no-sandbox']});
 let pass=0;
 const check=(name,trueValue)=>{assert.ok(trueValue,name);console.log('PASS '+name);pass++};
 try{
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(String(e)));
 const mock={partial:false,rename:false,release:false,delay:0,rate:false};
 let requests=0;
 // No outbound live requests. All GitHub responses are synthetic.
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='127.0.0.1') return route.continue();
  if(url.hostname==='cdn.tailwindcss.com') return route.fulfill({contentType:'application/javascript',body:'window.tailwind = {}'}); if(url.hostname!=='api.github.com') return route.abort();
  requests++;
  if(mock.delay) await new Promise(r=>setTimeout(r,mock.delay));
  let status=200,body;
  if(mock.rate){status=403;body={message:'secondary rate limit'};}
  else if(url.pathname==='/search/issues'){status=mock.partial?503:200;body=mock.partial?{message:'unavailable'}:{incomplete_results:false,total_count:5};}
  else if(url.pathname.endsWith('/releases/latest')){status=mock.release?200:404;body=mock.release?{tag_name:'v1.0',name:'v1.0',published_at:'2026-12-15T00:00:00Z',html_url:'https://github.com/a/b/releases/tag/v1.0',body:'notes'}:{};}
  else if(url.pathname.endsWith('/events')) body=[];
  else if(url.pathname.startsWith('/repos/')) body={id:123,full_name:mock.rename?'a/new':'a/b',description:'sample',language:'JavaScript',html_url:'https://github.com/a/b',license:{spdx_id:'MIT'},archived:false,pushed_at:'2026-12-15T00:00:00Z',created_at:'2026-12-15T00:00:00Z',stargazers_count:100,forks_count:10,open_issues_count:12};
  else {status=404;body={}}
  await route.fulfill({status,contentType:'application/json',headers:{'access-control-allow-origin':'*','access-control-expose-headers':'x-ratelimit-remaining,x-ratelimit-reset,retry-after','x-ratelimit-remaining':'10','x-ratelimit-limit':'60','retry-after':mock.rate?'120':'0'},body:JSON.stringify(body)});
 });
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 check('initial empty page without exception',await page.evaluate(()=>state.repos.length===0)&&!errors.length);
 check('add repo and verified snapshot',await page.evaluate(async()=>{await addRepo('a/b');return state.repos.length===1&&state.repos[0].openIssues.value===7&&state.snapshots.length===1}));
 mock.partial=true;
 check('partial sync and cache not in history',await page.evaluate(async()=>{await syncRepos(state.repos);return state.repos[0].openIssues.source==='cache'&&state.snapshots[0].openIssues===null&&document.getElementById('banner').textContent.includes('部分成功 1')}));
 mock.partial=false;mock.release=true;
 check('first observed release after verified absence notifies',await page.evaluate(async()=>{await syncRepos(state.repos);return state.notifications.some(n=>n.dedupeKey==='release|123|v1.0')}));
 check('release deduplication',await page.evaluate(async()=>{await syncRepos(state.repos);return state.notifications.filter(n=>n.dedupeKey==='release|123|v1.0').length===1}));
 mock.rename=true;
 check('repository rename migrates history',await page.evaluate(async()=>{await syncRepos(state.repos);return state.repos.length===1&&state.repos[0].fullName==='a/new'&&state.snapshots.every(s=>s.repositoryId==='a/new')}));
 await page.reload();
 check('atomic state reload',await page.evaluate(()=>state.repos.length===1&&state.notifications.length>0));
 mock.delay=250;
 check('reset while sync pending no resurrection',await page.evaluate(async()=>{const p=syncRepos(state.repos);state.syncSeq++;state.repos=[];await p;return state.repos.length===0}));
 mock.rename=false;
 check('remove while add pending no resurrection',await page.evaluate(async()=>{const p=addRepo('a/b');state.repos=[];await p;return state.repos.length===0}));
 mock.delay=0;mock.rate=true;let before=requests;
 check('secondary rate-limit pauses requests',await page.evaluate(async()=>{await addRepo('a/b');return state.backoffUntil>Date.now()+60000}));
 check('no follow-up network calls during backoff',requests-before===1);
 mock.rate=false;
 check('bad imported backup rejected before mutation',await page.evaluate(()=>validateBackup({schemaVersion:2,repos:[{fullName:'a/b'}]})!==null));
 check('quota failure generates persistent warning',await page.evaluate(()=>{const orig=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw Error('QuotaExceededError')};const result=persistAll();Storage.prototype.setItem=orig;return !result&&document.getElementById('storageWarning').textContent.includes('儲存失敗')}));
 check('no uncaught JS errors',!errors.length);
 console.log(pass+' browser checks passed; GitHub responses mocked.');
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
