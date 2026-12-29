'use client';
import { Download } from 'lucide-react';
import type { ReactNode } from 'react';
import { COUNT_KEYS, formatNum, growthText, healthOf, relTime } from '../lib/domain';
import type { CountKey, Repo } from '../lib/domain';
import { useStore } from './store';
import { Card, Checkbox, Empty, Hint, LinkButton, SourceBadge, Title } from './ui';

export function Compare() {
  const { repos, compare, toggleCompare } = useStore();
  const sel = compare.flatMap((id) => repos.find((r) => r.id === id) ?? []);
  const num = (k: CountKey) => function Cell(r: Repo) { return <><span className="block font-semibold tabular-nums">{formatNum(r.metrics[k]?.value)}</span><SourceBadge m={r.metrics[k]} /></>; };
  const rows: [string, (r: Repo) => ReactNode][] = [
    ['Stars', num('stars')], ['Forks', num('forks')], ['Open Issues', num('openIssues')], ['Open PRs', num('openPRs')],
    ['7 天 Stars', (r) => growthText(r.growth.d7)], ['30 天 Stars', (r) => growthText(r.growth.d30)],
    ['最新正式版', (r) => r.metrics.latestRelease?.value?.tagName ?? (r.metrics.latestRelease?.status === 'not_applicable' ? '沒有' : '未知')],
    ['最後 push', (r) => relTime(r.pushedAt)], ['語言', (r) => r.language ?? '未知'], ['授權', (r) => r.license ?? '未知'],
    ['健康分（自訂）', (r) => { const h = healthOf(r); return h.score === null ? '資料不足' : `${h.score}（${h.coverage}%）`; }],
    ['資料覆蓋率', (r) => `${COUNT_KEYS.filter((k) => r.metrics[k]?.value != null).length} / ${COUNT_KEYS.length} 個數字有資料`],
  ];
  if (repos.length < 2) return <Empty title="至少要追蹤兩個專案才能比較">先到總覽加入專案。</Empty>;
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Title className="mr-auto">選 2 到 5 個專案</Title>
        {sel.length >= 2 && <LinkButton href={`/api/export?format=compare&ids=${sel.map((r) => r.id).join(',')}`} download><Download className="size-4" aria-hidden />匯出 CSV</LinkButton>}</div>
      <div className="flex flex-wrap gap-2">{repos.map((r) => <label key={r.id} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-line-strong px-2.5 font-mono text-[13px] break-all"><Checkbox checked={compare.includes(r.id)} onChange={() => toggleCompare(r.id)} />{r.fullName}</label>)}</div>
      {sel.length < 2 ? <Empty title={sel.length ? '再選一個就能比較' : '還沒選專案'} /> : (
        <div className="overflow-x-auto"><table className="w-full text-left text-sm">
          <thead><tr className="border-b border-line"><th className="sticky left-0 bg-surface py-2 pr-3 text-muted">項目</th>{sel.map((r) => <th key={r.id} className="min-w-32 pr-4 font-mono text-[13px] break-all">{r.fullName}</th>)}</tr></thead>
          <tbody>{rows.map(([label, cell]) => <tr key={label} className="border-b border-line align-top"><th className="sticky left-0 bg-surface py-2.5 pr-3 font-medium whitespace-nowrap text-muted">{label}</th>{sel.map((r) => <td key={r.id} className="py-2.5 pr-4">{cell(r)}</td>)}</tr>)}</tbody>
        </table></div>)}
      <Hint>Issue 回應時間和 PR 合併時間還沒有採樣，所以不列出來。{sel.some((r) => r.growth.d7?.baseOrigin === 'import' || r.growth.d30?.baseOrigin === 'import') && ' * 是用匯入的歷史當基準。'}</Hint>
    </Card>
  );
}
