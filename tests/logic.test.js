// 從 index.html 擷取 LOGIC 段落測試純函式：node tests/logic.test.js
const fs = require('fs');
const path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\*LOGIC_START\*\/([\s\S]*?)\/\*LOGIC_END\*\//);
if (!m) { console.error('找不到 LOGIC 段落'); process.exit(1); }
const tmp = path.join(__dirname, '.logic-extracted.js');
fs.writeFileSync(tmp, m[1]);
const L = require(tmp);
let pass = 0, fail = 0;
function eq(name, got, want) {
  const g = JSON.stringify(got), w = JSON.stringify(want);
  if (g === w) { pass++; } else { fail++; console.error(`FAIL ${name}: got ${g} want ${w}`); }
}
// BUG-01/02 PR 拆分：0 是合法值、未知不估算
eq('split 0 PR', L.splitIssues(10, 0), { openIssues: 10, openPRs: 0 });
eq('split normal', L.splitIssues(100, 30), { openIssues: 70, openPRs: 30 });
eq('split unknown PR', L.splitIssues(100, null), { openIssues: null, openPRs: null });
eq('split clamp', L.splitIssues(5, 9), { openIssues: 0, openPRs: 9 });
// F01 成長率：1000→1100 = +100/+10%；零基準 N/A
eq('growth 10%', L.growth(1100, 1000), { delta: 100, pct: 10 });
eq('growth zero base', L.growth(50, 0), { delta: 50, pct: null });
eq('growth missing', L.growth(50, null), { delta: null, pct: null });
eq('growth negative', L.growth(900, 1000), { delta: -100, pct: -10 });
// baseline
const now = Date.parse('2026-12-15T00:00:00Z');
const snaps = [
  { repositoryId:'a/b', capturedAt:'2026-12-01T00:00:00Z', stars:900, source:'live' },
  { repositoryId:'a/b', capturedAt:'2026-12-07T00:00:00Z', stars:1000, source:'live' },
  { repositoryId:'a/b', capturedAt:'2026-12-14T00:00:00Z', stars:1100, source:'live' },
];
eq('baseline 7d', L.baselineSnapshot(snaps, 7, now).stars, 1000);
eq('baseline none', L.baselineSnapshot(snaps, 30, now), null);
// BUG-10 快照去重：同日保留最新、demo 不入歷史
const dedup = L.dedupeSnapshots([
  { repositoryId:'a/b', capturedAt:'2026-12-14T01:00:00Z', stars:1, source:'live' },
  { repositoryId:'a/b', capturedAt:'2026-12-14T23:00:00Z', stars:2, source:'live' },
  { repositoryId:'a/b', capturedAt:'2026-12-15T01:00:00Z', stars:3, source:'demo' },
]);
eq('dedupe count', dedup.length, 1);
eq('dedupe latest', dedup[0].stars, 2);
// BUG-08 合併：保留使用者欄位、已移除不復活
const cur = [{ fullName:'A/B', pinned:true, tags:['x'], stars:{value:1} },
             { fullName:'c/d', pinned:false, tags:[], stars:{value:5} }];
const upd = [{ fullName:'a/b', pinned:false, tags:[], stars:{value:99} },
             { fullName:'c/d', stars:{value:6} }];
const merged = L.mergeRepoLists(cur, upd, ['c/d']);
eq('merge count', merged.length, 1);
eq('merge keeps pinned', merged[0].pinned, true);
eq('merge keeps tags', merged[0].tags, ['x']);
eq('merge updates value', merged[0].stars.value, 99);
// F05 CSV 公式注入防護 + BOM
eq('csv formula', L.csvCell('=SUM(A1)'), "'=SUM(A1)");
eq('csv plus', L.csvCell('+cmd'), "'+cmd");
eq('csv quote', L.csvCell('a"b'), '"a""b"');
eq('csv bom', L.toCsv([['a']]).charCodeAt(0), 0xFEFF);
// BUG-11 XSS：惡意 HTML/URL 不執行
const xss = L.renderMarkdownSafe('<script>alert(1)</script> [x](javascript:alert(1)) **bold**');
eq('xss no script tag', xss.includes('<script>'), false);
eq('xss no javascript url', xss.includes('javascript:'), false);
eq('md bold', xss.includes('<strong>bold</strong>'), true);
eq('safeUrl js', L.safeUrl('javascript:alert(1)'), '#');
// parseOwnerRepo
eq('parse url', L.parseOwnerRepo('https://github.com/facebook/react.git'), 'facebook/react');
eq('parse plain', L.parseOwnerRepo(' facebook/react '), 'facebook/react');
eq('parse bad', L.parseOwnerRepo('not a repo'), null);
// F08 健康評分：確定性、缺資料重分配、低覆蓋不評分
eq('health full', L.healthScore({activity:100,issue:100,pr:100,release:100,growth:100,docs:100}).score, 100);
eq('health low coverage', L.healthScore({docs:100}).score, null);
eq('health reweight', L.healthScore({activity:80,release:60,docs:70}).coverage, 50);
// F05 備份驗證
const mkRepo = (name='a/b') => ({id:42,fullName:name,description:null,language:null,license:null,htmlUrl:'https://github.com/'+name,pushedAt:null,createdAt:null,lastAttemptAt:null,lastSuccessfulSyncAt:null,pinned:false,favorite:false,archived:false,isDemo:false,tags:[],workspaceIds:[],stars:L.metric(null),forks:L.metric(null),openIssues:L.metric(null),openPRs:L.metric(null),latestRelease:L.metric(null),recentActivity:L.metric(null)});
eq('backup ok', L.validateBackup({schemaVersion:1,repos:[mkRepo()]}), null);
eq('backup bad version', typeof L.validateBackup({schemaVersion:99,repos:[]}), 'string');
eq('backup bad repo', typeof L.validateBackup({schemaVersion:1,repos:[{fullName:'!!'}]}), 'string');
// V1.1 regressions: new acceptance criteria; existing fixture with missing metrics is rejected.
eq('old baseline no false daily growth',L.baselineSnapshot([{capturedAt:'2026-10-01T00:00:00Z',stars:100}],1,now),null);
eq('baseline tolerance 12h',L.baselineSnapshot([{capturedAt:'2026-12-13T10:00:00Z',stars:100}],1,now),null);
eq('invalid date rejected',L.dedupeSnapshots([{repositoryId:'a/b',capturedAt:'bad',source:'live',stars:99}]),[]);
eq('negative count rejected',L.dedupeSnapshots([{repositoryId:'a/b',capturedAt:'2026-12-14T00:00:00Z',source:'live',stars:-99}]),[]);
eq('legacy unknown provenance masked',L.dedupeSnapshots([{repositoryId:'a/b',capturedAt:'2026-12-14T00:00:00Z',source:'live',stars:10,openIssues:9}])[0].openIssues,null);
const r=mkRepo();r.stars=L.metric(200,'live','ok','2026-12-15T00:00:00Z');r.forks=L.metric(20,'live','ok','2026-12-15T00:00:00Z');r.openIssues=L.metric(7,'cache','stale','2026-12-14T00:00:00Z');
const fresh=L.freshSnapshot(r,'2026-12-15T00:00:00Z');
eq('partial snapshot no cache pollution',fresh.openIssues,null);
eq('partial snapshot source',fresh.fieldSources.openIssues,'unknown');
eq('partial status',L.syncCompleteness(r),false);
eq('invalid backup missing metrics',typeof L.validateBackup({schemaVersion:1,repos:[{fullName:'a/b'}]}),'string');
eq('backup invalid snapshots',typeof L.validateBackup({schemaVersion:2,repos:[mkRepo()],snapshots:[{repositoryId:'a/b',capturedAt:'bad',source:'live'}]}),'string');
eq('backup duplicate names',typeof L.validateBackup({schemaVersion:2,repos:[mkRepo(),mkRepo('A/B')]}),'string');
eq('backup verify prefs',typeof L.validateBackup({schemaVersion:2,repos:[mkRepo()],prefs:{autoSyncMin:-1}}),'string');
eq('backup invalid notification',typeof L.validateBackup({schemaVersion:2,repos:[],notifications:[{}]}),'string');
eq('rate secondary 403 retry',L.rateLimitWait(403,10,'120',null,'',now),120000);
eq('rate secondary body',L.rateLimitWait(403,10,null,null,'secondary rate limit',now),60000);
eq('rate permission 403',L.rateLimitWait(403,10,null,null,'Forbidden',now),null);
eq('rate primary honor reset',L.rateLimitWait(403,0,null,now+7200000,'',now),7200000);
eq('rename migration',L.migrateSnapshots([{repositoryId:'A/B',capturedAt:'2026-12-14T00:00:00Z',source:'live',stars:10}],'a/b','C/D')[0].repositoryId,'C/D');
eq('case insensitive lookup',L.snapshotsFor([{repositoryId:'A/B'}],{fullName:'a/b'}).length,1);

// 升級 V1.0 舊資料、合併匯入
const old1=Object.assign(mkRepo('a/old'),{pinned:true,tags:['x'],lastSuccessfulSyncAt:'2026-12-01T00:00:00Z'}), new1=Object.assign(mkRepo('a/new'),{tags:['y'],lastSuccessfulSyncAt:'2026-12-14T00:00:00Z'});
const mig=L.migrateLegacy({repos:[old1,new1,{fullName:'bad'},{fullName:'e/f',tags:['t',1]}],snapshots:[{repositoryId:'a/old',capturedAt:'2026-12-01T00:00:00Z',source:'live',stars:5},{capturedAt:'壞'}],workspaces:[{id:'w',name:'n'},{id:'w',name:'dup'}],notifications:'壞',prefs:{sort:'name',autoSyncMin:7}});
eq('migrate merges renamed duplicate',mig.data.repos.map(r=>[r.fullName,r.pinned,r.tags]),[['a/new',true,['y','x']],['e/f',false,['t']]]);
eq('migrate history follows rename',mig.data.snapshots.map(s=>s.repositoryId),['a/new']);
eq('migrate drops only bad items',[mig.dropped,mig.data.workspaces.length,mig.data.notifications.length,mig.data.prefs],[4,1,0,{sort:'name'}]);
eq('migrate result is valid',L.validateBackup(mig.data),null);
const demo=Object.assign(mkRepo('a/new'),{isDemo:true});
eq('import keeps newer data',L.mergeImportedRepos([new1],[Object.assign(mkRepo('a/new'),{lastSuccessfulSyncAt:'2026-12-01T00:00:00Z',language:'old'})])[0].language,null);
eq('import takes newer data',L.mergeImportedRepos([Object.assign(mkRepo('a/new'),{tags:['我的']})],[Object.assign({},new1,{language:'new'})]).map(r=>[r.language,r.tags]),[['new',['我的']]]);
eq('import demo never replaces real',L.mergeImportedRepos([mkRepo('a/new')],[demo])[0].isDemo,false);
eq('import real replaces demo',L.mergeImportedRepos([demo],[new1]).map(r=>[r.isDemo,r.tags]),[[false,['y']]]);

fs.unlinkSync(tmp);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

