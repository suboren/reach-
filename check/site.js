// Public site after go-live: V1.0 data made on the same address, then the real published page.
const {webkit,chromium,devices}=require('playwright');const fs=require('fs');const U='https://suboren.github.io/reach-/';
(async()=>{let bad=0;for(const [n,e] of [['webkit',webkit],['chromium',chromium]]){
 const b=await e.launch(),{defaultBrowserType,...d}=devices['iPhone 13'],c=await b.newContext({...d,deviceScaleFactor:2,locale:'zh-TW',timezoneId:'Asia/Taipei'}),p=await c.newPage(),err=[];p.on('pageerror',x=>err.push(String(x)));
 await p.route(U,r=>r.fulfill({contentType:'text/html; charset=utf-8',body:fs.readFileSync(process.env.V10_HTML)}));
 await p.goto(U);await p.fill('#repoInput','openai/whisper');await p.click('#addForm [type=submit]');await p.waitForFunction(()=>state.repos[0]?.lastAttemptAt);await p.waitForTimeout(2500);await p.click('[data-act=pin]');
 const old=await p.evaluate(()=>[document.title,JSON.stringify(Object.entries(localStorage).sort())]);
 await p.unroute(U);await p.goto(U+'?t='+Date.now(),{waitUntil:'networkidle'});
 const up=await p.evaluate(()=>[document.title,state.storageBlocked,state.repos.map(r=>[r.fullName,r.pinned,r.stars.value])]);
 await p.click('#syncAllBtn');await p.waitForFunction(()=>!state.syncing);const ban=await p.textContent('#banner');
 const kept=await p.evaluate(()=>JSON.stringify(Object.entries(localStorage).filter(([k])=>!k.includes('v1.1')).sort()));
 await p.screenshot({path:'shots/site-'+n+'.jpg',type:'jpeg',quality:72});
 console.log(JSON.stringify({n,old:old[0],up,ban,oldDataUntouched:kept===old[1],err}));
 if(err.length||up[1]||up[2].length!==1||!up[2][0][1]||kept!==old[1]||!up[0].includes('V1.1')) bad++;await b.close();}
 process.exit(bad?1:0)})().catch(e=>{console.log(e);process.exit(1)});
