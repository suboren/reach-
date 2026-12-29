'use client';
import dynamic from 'next/dynamic';
import { useMemo, useState } from 'react';
import type { CountKey } from '../lib/domain';
import type { Series } from './chart';
import { useFetch, useStore } from './store';
import { Badge, Button, Card, Checkbox, Empty, Growth, Hint, Loading, Select, Title, time } from './ui';

const Chart = dynamic(() => import('./chart'), { ssr: false, loading: () => <Loading label="準備圖表" /> });
type Row = { repoId: string; fullName: string; truncated: boolean; points: { t: string; v: number; origin: string }[] };
const METRICS: [CountKey, string][] = [['stars', 'Stars'], ['forks', 'Forks'], ['openIssues', 'Open Issues'], ['openPRs', 'Open PRs']];
const NO_ROWS: Row[] = [];

export function Trends() {
  const { repos, prefs, setPrefs, say } = useStore();
  const ranked = useMemo(() => [...repos].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.metrics.stars?.value ?? -1) - (a.metrics.stars?.value ?? -1)), [repos]);
  // 顏色跟著專案的位置固定，取消勾選別的專案時不會換色。
  const [picked, setPicked] = useState<(string | null)[] | null>(null);
  const slots = useMemo(() => picked ?? ranked.slice(0, 3).map((r) => r.id), [picked, ranked]);
  const { data, error, loading } = useFetch<{ from: string; to: string; series: Row[] }>(`/api/trends?metric=${prefs.trendMetric}&days=${prefs.trendRange}`);
  const rows = data?.series ?? NO_ROWS;
  const [delta, setDelta] = useState(false), [table, setTable] = useState(false);
  const series = useMemo(() => slots.flatMap((id, slot): Series[] => { const r = rows.find((x) => x.repoId === id); return r && r.points.length ? [{ id: r.repoId, name: r.fullName, slot, points: delta ? r.points.map((p) => ({ ...p, v: p.v - r.points[0]!.v })) : r.points }] : []; }), [slots, rows, delta]);
  const label = METRICS.find(([k]) => k === prefs.trendMetric)![1] + (delta ? ' 變化' : '');
  const toggle = (id: string) => {
    const next = [...slots], at = next.indexOf(id);
    if (at >= 0) next[at] = null;
    else { const free = next.findIndex((x) => x === null || !repos.some((r) => r.id === x)); if (free >= 0) next[free] = id; else if (next.length < 5) next.push(id); else return say('warn', '圖上一次最多 5 個專案'); }
    setPicked(next);
  };
  const enough = series.some((s) => s.points.length >= 2);
  if (!repos.length) return <Empty title="還沒有追蹤的專案">先到總覽加入專案，每次同步都會留下一筆真實紀錄。</Empty>;
  return (
    <>
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Title className="mr-auto">歷史趨勢</Title>
          <Select aria-label="時間範圍" value={prefs.trendRange} onChange={(e) => setPrefs({ trendRange: Number(e.target.value) as 7 })}><option value={7}>7 天</option><option value={30}>30 天</option><option value={90}>90 天</option><option value={365}>1 年</option></Select>
          <Select aria-label="指標" value={prefs.trendMetric} onChange={(e) => setPrefs({ trendMetric: e.target.value as CountKey })}>{METRICS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>
          <div role="group" aria-label="畫法" className="flex gap-1"><Button variant={delta ? 'default' : 'on'} aria-pressed={!delta} onClick={() => setDelta(false)}>總數</Button><Button variant={delta ? 'on' : 'default'} aria-pressed={delta} onClick={() => setDelta(true)}>變化</Button></div>
        </div>
        {error ? <p className="text-sm text-danger">{error}</p> : loading ? <Loading label="讀取歷史" /> : !enough
          ? <Empty title="資料不足">{slots.every((x) => x === null) ? '勾選下面的專案就會畫出來。' : '同一個專案至少要有兩次同步，才畫得出線。這裡不會補造數字。'}</Empty>
          : <Chart series={series} label={label} />}
        <fieldset className="flex flex-wrap gap-2"><legend className="mb-2 text-[13px] text-muted">選擇要畫的專案，最多 5 個</legend>
          {ranked.map((r) => { const slot = slots.indexOf(r.id); return (
            <label key={r.id} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line-strong px-2.5 font-mono text-[13px] break-all">
              <Checkbox checked={slot >= 0} onChange={() => toggle(r.id)} />{slot >= 0 && <span aria-hidden className="h-0.5 w-4 rounded" style={{ background: `var(--series-${slot + 1})` }} />}{r.fullName}
            </label>); })}
        </fieldset>
        <Hint>{delta && '「變化」是和這段時間第一筆採樣相比，大小差很多的專案也能放在一起看。'}每個點都是一次真實採樣。空心圓是從備份匯入的，不是這個網站自己取得的。{rows.some((r) => r.truncated) && ' 紀錄太多的專案只畫最近 2,000 筆。'}</Hint>
        {enough && <details open={table} onToggle={(e) => setTable(e.currentTarget.open)}><summary className="py-1 text-sm font-semibold text-brand-ink">用表格看這些數字</summary>
          <div className="mt-2 max-h-80 overflow-auto"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-surface"><tr className="border-b border-line"><th className="py-2 pr-3">專案</th><th className="pr-3">時間</th><th className="pr-3 text-right">{label}</th><th>來源</th></tr></thead>
            <tbody>{series.flatMap((s) => s.points.slice(-200).reverse().map((p) => <tr key={s.id + p.t + p.origin} className="border-b border-line"><td className="py-1.5 pr-3 font-mono text-[13px] break-all">{s.name}</td><td className="pr-3 tabular-nums">{time(p.t)}</td><td className="pr-3 text-right tabular-nums">{p.v.toLocaleString('en-US', { signDisplay: delta ? 'exceptZero' : 'auto' })}</td><td><Badge tone={p.origin === 'import' ? 'import' : 'live'}>{p.origin === 'import' ? '匯入' : '採樣'}</Badge></td></tr>))}</tbody></table></div></details>}
      </Card>
      <Card><Title className="mb-1">Stars 成長</Title><Hint className="mb-3">拿接近 24 小時、7 天、30 天前的真實採樣來比，24 小時最多早 12 小時，7 和 30 天最多早 24 小時。找不到就寫資料不足。</Hint>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-line text-muted"><th className="py-2 pr-3">專案</th><th className="pr-3 whitespace-nowrap">24 小時</th><th className="pr-3 whitespace-nowrap">7 天</th><th className="whitespace-nowrap">30 天</th></tr></thead>
          <tbody>{ranked.map((r) => <tr key={r.id} className="border-b border-line align-top"><td className="min-w-28 py-2 pr-3 font-mono text-[13px] break-all">{r.fullName}</td>
            {(['d1', 'd7', 'd30'] as const).map((k) => { const g = r.growth[k]; return <td key={k} className="py-2 pr-3 whitespace-nowrap"><Growth g={g} />{g && <span className="block text-[11px] text-muted">{new Date(g.from).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} 起</span>}</td>; })}</tr>)}</tbody></table></div>
        {repos.some((r) => Object.values(r.growth).some((g) => g?.baseOrigin === 'import')) && <Hint className="mt-2">* 用匯入的歷史當基準。</Hint>}
        {!!picked && <Button variant="ghost" size="sm" className="mt-2" onClick={() => setPicked(null)}>恢復預設的圖</Button>}
      </Card>
    </>
  );
}
