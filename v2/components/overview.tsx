'use client';
import { GitFork, GitPullRequest, Pin, RefreshCw, Star, Trash2, CircleDot } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatNum, growthText, healthOf, relTime, repoName } from '../lib/domain';
import type { CountKey, Repo, RepoEvent } from '../lib/domain';
import { useFetch, useStore } from './store';
import { Badge, Button, Card, Checkbox, Empty, Hint, Input, LinkButton, Loading, Select, SourceBadge, Title, reasonText, time } from './ui';

const STATUS = { not_synced: '尚未同步', running: '同步中', complete: '完整同步', partial: '部分同步', failed: '同步失敗' } as const;
type Quota = { credential: string } & Record<'core' | 'search', { used: number; maxCalls: number; windowSeconds: number; blockedUntil: string | null; githubRemaining: number | null; githubLimit: number | null }>;

function Stats() {
  const { repos } = useStore();
  const quota = useFetch<Quota>('/api/quota');
  const sum = (k: CountKey) => {
    const v = repos.map((r) => r.metrics[k]?.value).filter((x): x is number => typeof x === 'number');
    return { text: v.length ? formatNum(v.reduce((a, b) => a + b, 0)) : '未知', known: v.length };
  };
  const s = sum('stars'), i = sum('openIssues'), p = sum('openPRs'), all = repos.length;
  const last = (st: string) => repos.filter((r) => r.lastStatus === st && r.lastSuccessAt).map((r) => r.lastSuccessAt!).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
  const filled = repos.reduce((n, r) => n + (['stars', 'forks', 'openIssues', 'openPRs', 'latestRelease', 'recentActivity'] as const).filter((k) => (r.metrics[k]?.source ?? 'unknown') !== 'unknown').length, 0);
  const q = (x: Quota['core'] | undefined, name: string) => (!x ? null : x.blockedUntil ? `${name} 暫停到 ${time(x.blockedUntil)}` : `${name} 剩 ${x.maxCalls - x.used}/${x.maxCalls}`);
  const card = (label: string, value: string, sub: string) => (
    <div className="rounded-2xl border border-line bg-surface p-4"><p className="text-[13px] text-muted">{label}</p><p className="mt-0.5 text-2xl font-bold tabular-nums">{value}</p><p className="text-[12px] text-muted">{sub}</p></div>
  );
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {card('追蹤專案', String(all), `資料覆蓋率 ${all ? Math.round(filled / (all * 6) * 100) : 0}%`)}
        {card('總 Stars', s.text, `已知 ${s.known}/${all} 個專案`)}
        {card('Open Issues', i.text, `已知 ${i.known}/${all}，不含 PR`)}
        {card('Open PRs', p.text, `已知 ${p.known}/${all}`)}
      </div>
      <p className="px-1 text-[12px] leading-relaxed text-muted">
        最後完整同步 {time(last('complete'))} · 最後部分同步 {time(last('partial'))}
        {quota.data && <> · GitHub 額度：{[q(quota.data.core, '一般'), q(quota.data.search, '搜尋')].filter(Boolean).join('、')}</>}
      </p>
    </div>
  );
}
function RepoCard({ r }: { r: Repo }) {
  const s = useStore(), h = healthOf(r), rel = r.metrics.latestRelease;
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); await fn(); setBusy(false); };
  const cell = (k: CountKey, label: string, Icon: typeof Star) => (
    <div className="min-w-0"><p className="flex items-center gap-1 text-[12px] text-muted"><Icon className="size-3.5" aria-hidden />{label}</p>
      <p className="text-lg font-bold tabular-nums" title={r.metrics[k]?.value?.toLocaleString('en-US')}>{formatNum(r.metrics[k]?.value)}</p><SourceBadge m={r.metrics[k]} /></div>
  );
  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4" aria-label={r.fullName}>
      <div>
        <div className="flex items-start gap-2">
          <button className="min-w-0 flex-1 text-left font-mono font-bold break-all hover:text-brand-ink" onClick={() => s.open(r.id)}>{r.fullName}</button>
          <Badge tone={r.lastStatus === 'complete' ? 'live' : r.lastStatus === 'not_synced' || r.lastStatus === 'running' ? 'plain' : 'cache'}>{STATUS[r.lastStatus]}</Badge>
        </div>
        <p className="mt-1 line-clamp-2 text-sm text-muted">{r.description || '（沒有說明）'}</p>
        {r.lastError && <p className="mt-1 text-[13px] text-cache">{r.lastStatus === 'partial' && '部分資料這次沒讀到：'}{reasonText(r.lastError)}</p>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {r.language && <Badge>{r.language}</Badge>}{r.archived && <Badge tone="cache">已封存</Badge>}
        {s.workspaces.filter((w) => r.workspaceIds.includes(w.id)).map((w) => <Badge key={w.id} tone="brand">{w.name}</Badge>)}
        {r.tags.map((t) => <Badge key={t}>#{t}</Badge>)}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-2 xl:grid-cols-4">
        {cell('stars', 'Stars', Star)}{cell('forks', 'Forks', GitFork)}{cell('openIssues', 'Issues', CircleDot)}{cell('openPRs', 'PRs', GitPullRequest)}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
        <dt className="text-muted">最新版本</dt><dd className="min-w-0 break-all">{rel?.value ? <><span className="font-mono">{rel.value.tagName}</span> <SourceBadge m={rel} /></> : rel?.status === 'not_applicable' ? '沒有正式版' : '未知'}</dd>
        <dt className="text-muted">最後 push</dt><dd>{relTime(r.pushedAt)}</dd>
        <dt className="text-muted">7 天 Stars</dt><dd className="tabular-nums">{growthText(r.growth.d7)}</dd>
        <dt className="text-muted">健康分</dt><dd>{h.score === null ? '資料不足' : `${h.score}（用了 ${h.coverage}% 的項目，自訂評分）`}</dd>
      </dl>
      <div className="mt-auto flex flex-wrap gap-2">
        <Button size="sm" variant={r.pinned ? 'on' : 'default'} aria-pressed={r.pinned} disabled={busy} onClick={() => act(() => s.patch(r.id, { pinned: !r.pinned }))}><Pin className="size-4" aria-hidden />{r.pinned ? '已置頂' : '置頂'}</Button>
        <Button size="sm" variant={r.favorite ? 'on' : 'default'} aria-pressed={r.favorite} disabled={busy} onClick={() => act(() => s.patch(r.id, { favorite: !r.favorite }))}><Star className={r.favorite ? 'size-4 fill-current' : 'size-4'} aria-hidden />{r.favorite ? '已收藏' : '收藏'}</Button>
        <label className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-line-strong px-2.5 text-[13px] font-semibold"><Checkbox checked={s.compare.includes(r.id)} onChange={() => s.toggleCompare(r.id)} />比較</label>
        <Button size="sm" disabled={!!s.progress} onClick={() => s.sync([r], r.fullName)}><RefreshCw className="size-4" aria-hidden />同步</Button>
        <LinkButton size="sm" href={`https://github.com/${r.fullName}`} target="_blank" rel="noopener noreferrer">GitHub</LinkButton>
        <Button size="sm" variant="danger" disabled={busy} onClick={() => { if (confirm(`不再追蹤 ${r.fullName}？\n歷史會保留，之後重新加入會接回來。`)) void act(() => s.run(() => api(`/api/repos/${r.id}`, { method: 'DELETE' }), `已移除 ${r.fullName}，歷史仍保留`)); }}><Trash2 className="size-4" aria-hidden />移除</Button>
      </div>
    </article>
  );
}
function Activity() {
  const { data, error, loading } = useFetch<{ events: RepoEvent[] }>('/api/activity');
  return (
    <Card>
      <Title>最近事件</Title><Hint className="mb-3">來自 GitHub 公開事件，只有最近的部分，不保證完整或即時。</Hint>
      {loading ? <Loading /> : error ? <p className="text-sm text-danger">{error}</p> : !data?.events.length ? <p className="text-sm text-muted">還沒有事件，同步後會出現在這裡。</p> : (
        <ul className="max-h-[480px] divide-y divide-line overflow-y-auto">
          {data.events.map((e) => (
            <li key={e.repo + e.id} className="py-2.5 text-sm"><a href={e.url} target="_blank" rel="noopener noreferrer" className="break-words hover:text-brand-ink">{e.title}</a>
              <p className="text-[12px] text-muted"><span className="font-mono">{e.repo}</span> · {relTime(e.createdAt)}</p></li>
          ))}
        </ul>
      )}
    </Card>
  );
}
export function Overview() {
  const s = useStore(), { repos, prefs } = s;
  const [name, setName] = useState(''), [adding, setAdding] = useState(false), [error, setError] = useState('');
  const [q, setQ] = useState(''), [lang, setLang] = useState(''), [ws, setWs] = useState(''), [tag, setTag] = useState('');
  const uniq = (x: (string | null)[]) => [...new Set(x.filter((v): v is string => !!v))].sort();
  const star = (r: Repo) => r.metrics.stars?.value ?? -1;
  const sorts: Record<typeof prefs.sort, (a: Repo, b: Repo) => number> = {
    pinned: (a, b) => Number(b.pinned) - Number(a.pinned) || star(b) - star(a), stars: (a, b) => star(b) - star(a),
    growth: (a, b) => (b.growth.d7?.pct ?? -Infinity) - (a.growth.d7?.pct ?? -Infinity) || star(b) - star(a), pushed: (a, b) => Date.parse(b.pushedAt ?? '1970') - Date.parse(a.pushedAt ?? '1970'),
    name: (a, b) => a.fullName.localeCompare(b.fullName),
  };
  const needle = q.trim().toLowerCase();
  const shown = repos.filter((r) => (!needle || `${r.fullName} ${r.description ?? ''}`.toLowerCase().includes(needle)) && (!lang || r.language === lang) && (!ws || r.workspaceIds.includes(ws)) && (!tag || r.tags.includes(tag)) && (!prefs.favOnly || r.favorite)).sort(sorts[prefs.sort]);
  return (
    <>
      <Stats />
      <Card className="space-y-3">
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={async (e) => {
          e.preventDefault();
          if (!repoName(name)) return setError('請輸入 owner/repo，或貼上 GitHub 網址');
          setError(''); setAdding(true);
          if (await s.add(name)) setName('');
          setAdding(false);
        }}>
          <Input className="flex-1 font-mono" value={name} onChange={(e) => { setName(e.target.value); setError(''); }} placeholder="owner/repo 或 GitHub 網址" aria-label="新增追蹤專案" aria-invalid={!!error} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
          <Button type="submit" variant="primary" disabled={adding}>{adding ? '加入中…' : '新增追蹤'}</Button>
        </form>
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <Input className="col-span-2 sm:min-w-40 sm:flex-1" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋專案" aria-label="搜尋" type="search" />
          <Select aria-label="語言" value={lang} onChange={(e) => setLang(e.target.value)}><option value="">全部語言</option>{uniq(repos.map((r) => r.language)).map((l) => <option key={l}>{l}</option>)}</Select>
          <Select aria-label="工作區" value={ws} onChange={(e) => setWs(e.target.value)}><option value="">全部工作區</option>{s.workspaces.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</Select>
          <Select aria-label="標籤" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">全部標籤</option>{uniq(repos.flatMap((r) => r.tags)).map((t) => <option key={t}>{t}</option>)}</Select>
          <Select aria-label="排序" value={prefs.sort} onChange={(e) => s.setPrefs({ sort: e.target.value as typeof prefs.sort })}>
            <option value="pinned">置頂優先</option><option value="stars">Stars 多到少</option><option value="growth">7 天成長率</option><option value="pushed">最近 push</option><option value="name">名稱</option>
          </Select>
          <label className="flex min-h-10 items-center gap-2 text-sm"><Checkbox checked={prefs.favOnly} onChange={(e) => s.setPrefs({ favOnly: e.target.checked })} />只看收藏</label>
          <span className="self-center text-right text-[13px] text-muted">顯示 {shown.length} / {repos.length}</span>
        </div>
      </Card>
      {!repos.length ? <Empty title="還沒有追蹤的專案"><p>在上面輸入 owner/repo，或到「工作區 / 設定」匯入 V1.1 的備份。</p></Empty>
        : !shown.length ? <Empty title="沒有符合條件的專案"><Button size="sm" className="mt-2" onClick={() => { setQ(''); setLang(''); setWs(''); setTag(''); if (prefs.favOnly) s.setPrefs({ favOnly: false }); }}>清除篩選</Button></Empty>
          : <div className="grid gap-4 md:grid-cols-2">{shown.map((r) => <RepoCard key={r.id} r={r} />)}</div>}
      {repos.some((r) => r.growth.d7?.baseOrigin === 'import') && <Hint className="px-1">* 成長是用匯入的歷史當基準，不是這個網站自己取得的數字。</Hint>}
      {repos.length > 0 && <Activity />}
    </>
  );
}
