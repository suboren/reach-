'use client';
import { useState } from 'react';
import { HEALTH_LABELS, growthText, healthOf, relTime } from '../lib/domain';
import type { CountKey, HealthPart, Repo } from '../lib/domain';
import { Markdown } from './markdown';
import { useFetch, useStore } from './store';
import { Badge, Button, Checkbox, Hint, Input, LinkButton, Loading, Sheet, SourceBadge, Title, reasonText, time } from './ui';

type Full = Repo & { aliases: string[]; attempts: { startedAt: string; status: string; reason: string | null }[] };
const STATUS: Record<string, string> = { running: '同步中', complete: '完整成功', partial: '部分成功', failed: '失敗' };

export function Detail() {
  const s = useStore();
  const { data, error } = useFetch<{ repo: Full }>(s.detail ? `/api/repos/${s.detail}` : null);
  const r = data?.repo;
  return (
    <Sheet open={!!s.detail} onClose={() => s.open(null)} title={r?.fullName ?? '專案詳情'} subtitle={r?.description ?? undefined}
      footer={r && <><Button disabled={!!s.progress} onClick={() => s.sync([r], r.fullName)}>同步這個專案</Button><LinkButton href={`https://github.com/${r.fullName}`} target="_blank" rel="noopener noreferrer">在 GitHub 開啟</LinkButton></>}>
      {error ? <p className="text-sm text-danger">{error}</p> : !r ? <Loading /> : <Body key={r.id} r={r} />}
    </Sheet>
  );
}
function Body({ r }: { r: Full }) {
  const s = useStore(), h = healthOf(r), rel = r.metrics.latestRelease, events = r.metrics.recentActivity;
  const [tags, setTags] = useState(r.tags.join(', ')), [readme, setReadme] = useState(false);
  // 先顯示勾選結果再存檔；存檔失敗會跳訊息並回到原本的樣子。
  const [draft, setDraft] = useState<string[] | null>(null), mine = draft ?? r.workspaceIds;
  const join = async (id: string, on: boolean) => {
    const next = on ? [...mine, id] : mine.filter((x) => x !== id);
    setDraft(next); await s.patch(r.id, { workspaceIds: next }); setDraft((d) => (d === next ? null : d));
  };
  const stat = (k: CountKey, label: string) => (
    <div className="rounded-xl border border-line p-3"><p className="text-[13px] text-muted">{label}</p><p className="text-xl font-bold tabular-nums">{r.metrics[k]?.value?.toLocaleString('en-US') ?? '未知'}</p><SourceBadge m={r.metrics[k]} /></div>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-2">{stat('stars', 'Stars')}{stat('forks', 'Forks')}{stat('openIssues', 'Open Issues')}{stat('openPRs', 'Open PRs')}</div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {([['語言', r.language ?? '未知'], ['授權', r.license ?? '未知'], ['最後 push', relTime(r.pushedAt)], ['最後嘗試同步', time(r.lastAttemptAt)], ['最後成功同步', time(r.lastSuccessAt)],
          ['約 24 小時', growthText(r.growth.d1)], ['約 7 天', growthText(r.growth.d7)], ['約 30 天', growthText(r.growth.d30)], ['歷史紀錄', `${r.snapshotCount} 筆`],
          ...(r.aliases.length ? [['用過的名稱', r.aliases.join('、')]] : [])] as [string, string][]).map(([k, v]) => <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
      </dl>
      <section className="space-y-2"><Title>標籤與工作區</Title>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void s.patch(r.id, { tags: tags.split(/[,，]/).map((t) => t.trim()).filter(Boolean) }); }}>
          <Input className="min-w-0 flex-1" value={tags} onChange={(e) => setTags(e.target.value)} aria-label="標籤，用逗號分開" placeholder="用逗號分開" /><Button type="submit">儲存標籤</Button>
        </form>
        {s.workspaces.length ? <div className="flex flex-wrap gap-x-4 gap-y-1">{s.workspaces.map((w) => (
          <label key={w.id} className="flex min-h-9 items-center gap-2 text-sm"><Checkbox checked={mine.includes(w.id)} onChange={(e) => join(w.id, e.target.checked)} />{w.name}</label>
        ))}</div> : <Hint>還沒有工作區，可以到「工作區 / 設定」建立。</Hint>}
      </section>
      <section className="space-y-2"><div className="flex flex-wrap items-center gap-2"><Title>最新正式版</Title><SourceBadge m={rel} /></div>
        {rel?.value ? <><p className="text-sm"><a className="font-mono font-semibold text-brand-ink underline break-all" href={rel.value.url} target="_blank" rel="noopener noreferrer">{rel.value.tagName}</a> <span className="text-muted">{rel.value.publishedAt ? new Date(rel.value.publishedAt).toLocaleDateString('zh-TW') : ''}</span></p>
          <details><summary className="py-1 text-sm font-semibold text-brand-ink">看更新內容</summary><div className="mt-2 max-h-96 overflow-y-auto rounded-xl border border-line p-3"><Markdown text={rel.value.body} /></div></details></>
          : <p className="text-sm text-muted">{rel?.status === 'not_applicable' ? '這個專案沒有發布正式版。' : `未知${rel?.error ? `：${reasonText(rel.error)}` : ''}`}</p>}
      </section>
      <section className="space-y-2"><Title>README</Title>{readme ? <Readme id={r.id} /> : <Button onClick={() => setReadme(true)}>讀取 README</Button>}</section>
      <section className="space-y-1"><Title>健康分（自訂，不是 GitHub 官方）</Title>
        <p className="text-sm">{h.score === null ? `資料不足，不評分（只有 ${h.coverage}% 的項目有資料）` : `${h.score} / 100（用了 ${h.coverage}% 的項目）`}</p>
        <ul className="text-[13px] text-muted">{(Object.keys(h.parts) as HealthPart[]).map((k) => <li key={k}>{HEALTH_LABELS[k]}（{h.parts[k].weight}%）：{h.parts[k].score === null ? '沒有資料' : Math.round(h.parts[k].score!)}</li>)}</ul>
      </section>
      <section className="space-y-1"><div className="flex flex-wrap items-center gap-2"><Title>最近事件</Title><SourceBadge m={events} /></div>
        {events?.value?.length ? <ul className="divide-y divide-line">{events.value.map((e) => <li key={e.id} className="py-2 text-sm"><a href={e.url} target="_blank" rel="noopener noreferrer" className="break-words hover:text-brand-ink">{e.title}</a> <span className="text-[12px] text-muted">{relTime(e.createdAt)}</span></li>)}</ul> : <p className="text-sm text-muted">沒有事件資料</p>}
      </section>
      <section className="space-y-1"><Title>最近的同步</Title>
        {r.attempts.length ? <ul className="space-y-1 text-[13px]">{r.attempts.map((a) => <li key={a.startedAt} className="flex flex-wrap gap-2"><span className="tabular-nums">{time(a.startedAt)}</span><Badge tone={a.status === 'complete' ? 'live' : a.status === 'running' ? 'plain' : 'cache'}>{STATUS[a.status]}</Badge>{a.reason && <span className="text-muted">{reasonText(a.reason)}</span>}</li>)}</ul> : <p className="text-sm text-muted">還沒有同步過</p>}
      </section>
      <p className="text-[12px] text-muted">GitHub ID {r.githubId}</p>
    </>
  );
}
function Readme({ id }: { id: string }) {
  const { data, error } = useFetch<{ text: string | null; fetchedAt: string }>(`/api/repos/${id}/readme`);
  if (error) return <p className="text-sm text-danger">{error}</p>;
  if (!data) return <Loading />;
  return data.text === null ? <p className="text-sm text-muted">這個專案沒有 README。</p>
    : <div className="space-y-2"><Hint>取得時間 {time(data.fetchedAt)}，圖片不顯示。</Hint><div className="max-h-[70vh] overflow-y-auto rounded-xl border border-line p-3"><Markdown text={data.text} /></div></div>;
}
