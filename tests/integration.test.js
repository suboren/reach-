// Executes the actual inline scripts in Node VM with mocked DOM, storage and GitHub responses.
// Not a real-browser or live-API E2E test.
const vm=require('vm'),fs=require('fs'),path=require('path'),assert=require('assert/strict');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).filter(s=>s.trim());
const data=new Map(),nodes=new Map(),mock={partial:false,rename:false,release:false,delay:0,rate:false,quota:false};
let requests=0,pass=0;
function element(id){if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',classList:{add(){},remove(){},toggle(){}},setAttribute(){},addEventListener(){},focus(){}});return nodes.get(id)}
const storage={getItem:k=>data.has(k)?data.get(k):null,setItem(k,v){if(mock.quota)throw Error('QuotaExceededError');data.set(k,v)}};
async function fetchMock(raw){
 requests++;const u=new URL(raw);assert.equal(u.hostname,'api.github.com');
 if(mock.delay)await new Promise(r=>setTimeout(r,mock.delay));
 let status=200,body;
 if(mock.rate){status=403;body={message:'secondary rate limit'};}
 else if(u.pathname==='/search/issues'){status=mock.partial?503:200;body=mock.partial?{}:{total_count:5,incomplete_results:false};}
 else if(u.pathname.endsWith('/releases/latest')){status=mock.release?200:404;body=mock.release?{tag_name:'v1.0',name:'v1.0',published_at:'2026-12-15T00:00:00Z',html_url:'https://github.com/a/b/releases',body:'notes'}:{};}
 else if(u.pathname.endsWith('/events'))body=[];
 else body={id:123,full_name:mock.rename?'a/new':'a/b',description:'sample',language:'JavaScript',html_url:'https://github.com/a/b',license:{spdx_id:'MIT'},archived:false,pushed_at:'2026-12-15T00:00:00Z',created_at:'2026-12-15T00:00:00Z',stargazers_count:100,forks_count:10,open_issues_count:12};
 return {status,ok:status===200,headers:{get(k){return ({'x-ratelimit-remaining':'10','x-ratelimit-limit':'60','retry-after':mock.rate?'120':null})[k]??null}},json:async()=>body};
}
function makeContext(){const c=vm.createContext({tailwind:{},console,URL,AbortController,setTimeout,clearTimeout,setInterval:()=>1,clearInterval(){},fetch:fetchMock,localStorage:storage,
document:{getElementById:element,querySelectorAll:()=>[],body:{addEventListener(){}},documentElement:{classList:{add(){},toggle(){}}},addEventListener(){},visibilityState:'visible'},window:{addEventListener(){}},navigator:{onLine:true},matchMedia:()=>({matches:false}),confirm:()=>true});
 for(const script of scripts)vm.runInContext(script,c);
 return c;}
let c=makeContext();const run=code=>vm.runInContext(code,c);const check=(name,result)=>{assert.ok(result,name);console.log('PASS '+name);pass++};
(async()=>{
check('initial empty',run('state.repos.length===0'));
check('add and snapshot',await run('(async()=>{await addRepo("a/b");return state.repos.length===1&&state.repos[0].openIssues.value===7&&state.snapshots.length===1})()'));
mock.partial=true;
check('partial sync',await run('(async()=>{await syncRepos(state.repos);return state.repos[0].openIssues.source==="cache"&&state.snapshots[0].openIssues===null&&$("banner").innerHTML.includes("部分成功 1")})()'));
mock.partial=false;mock.release=true;
check('first release after absence',await run('(async()=>{await syncRepos(state.repos);return state.notifications.some(n=>n.dedupeKey==="release|123|v1.0")})()'));
check('release dedupe',await run('(async()=>{await syncRepos(state.repos);return state.notifications.filter(n=>n.dedupeKey==="release|123|v1.0").length===1})()'));
mock.rename=true;
check('rename preserves history',await run('(async()=>{await syncRepos(state.repos);return state.repos.length===1&&state.repos[0].fullName==="a/new"&&state.snapshots.every(s=>s.repositoryId==="a/new")})()'));
c=makeContext();check('atomic persistence reload',run('state.repos.length===1&&state.notifications.length>0'));
mock.delay=30;
check('reset during sync',await run('(async()=>{const p=syncRepos(state.repos);state.syncSeq++;state.repos=[];await p;return state.repos.length===0})()'));
mock.rename=false;
check('delete during add',await run('(async()=>{const p=addRepo("a/b");removeRepo("a/b");await p;return state.repos.length===0})()'));
mock.delay=0;mock.rate=true;const before=requests;
check('secondary 403 backoff',await run('(async()=>{await addRepo("a/b");return state.backoffUntil>Date.now()+60000})()'));
check('backoff no additional network',requests-before===1);
mock.rate=false;mock.quota=true;
check('storage warning',run('!persistAll()&&$("storageWarning").textContent.includes("儲存失敗")'));
mock.quota=false;
data.set('repopulse.v1.1.state','{broken');
c=makeContext();
check('corrupt storage not overwritten',run('state.storageBlocked&&!persistAll()')&&data.get('repopulse.v1.1.state')==='{broken');
console.log(pass+' integration checks passed (mocked DOM/network/storage).');
})().catch(e=>{console.error(e);process.exitCode=1});
