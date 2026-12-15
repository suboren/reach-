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
eq('backup ok', L.validateBackup({schemaVersion:1,repos:[{fullName:'a/b'}]}), null);
eq('backup bad version', typeof L.validateBackup({schemaVersion:2,repos:[]}), 'string');
eq('backup bad repo', typeof L.validateBackup({schemaVersion:1,repos:[{fullName:'!!'}]}), 'string');
fs.unlinkSync(tmp);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
