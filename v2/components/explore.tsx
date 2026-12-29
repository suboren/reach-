'use client';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatNum } from '../lib/domain';
import { explain, useStore } from './store';
import { Button, Card, Empty, Hint, Input, Loading, Select, Title, time } from './ui';

type Item = { githubId: number; fullName: string; description: string | null; language: string | null; stars: number; createdAt: string };
type Result = { total: number; incomplete: boolean; items: Item[]; page: number; fetchedAt: string };
const RANGE = { 1: '今天', 7: '一週內', 30: '一個月內' } as const;

export function Explore() {
  const { repos, add } = useStore();
  const [form, setForm] = useState({ days: 7 as keyof typeof RANGE, topic: '', lang: '', minStars: '50' });
  const [asked, setAsked] = useState(form), [res, setRes] = useState<Result | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [adding, setAdding] = useState<number | null>(null);
  const go = async (f: typeof form, page: number) => {
    setBusy(true); setError('');
    try { setRes(await api<Result>('/api/explore?' + new URLSearchParams({ days: String(f.days), topic: f.topic, lang: f.lang, minStars: f.minStars || '0', page: String(page) }))); setAsked(f); } catch (e) { setError(explain(e)); }
    setBusy(false);
  };
  const last = res ? Math.min(5, Math.ceil(res.total / 20)) : 0;
  return (
    <Card className="space-y-4">
      <div><Title>熱門新專案</Title><Hint>找最近建立的專案，照累計 Stars 排。這不是每天的成長排行。</Hint></div>
      <form className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap" onSubmit={(e) => { e.preventDefault(); void go(form, 1); }}>
        <Select aria-label="建立時間" value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) as 7 })}>{Object.entries(RANGE).map(([d, l]) => <option key={d} value={d}>{l}建立</option>)}</Select>
        <Input aria-label="語言" placeholder="語言，如 Python" value={form.lang} onChange={(e) => setForm({ ...form, lang: e.target.value })} />
        <Input aria-label="主題或關鍵字" className="col-span-2 sm:flex-1" placeholder="主題或關鍵字，如 llm" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} />
        <label className="flex items-center gap-2 text-sm whitespace-nowrap">最低 Stars<Input type="number" inputMode="numeric" min={0} className="w-full min-w-0 sm:w-24" value={form.minStars} onChange={(e) => setForm({ ...form, minStars: e.target.value })} /></label>
        <Button type="submit" variant="primary" disabled={busy}>{busy ? '查詢中…' : '查詢'}</Button>
      </form>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {busy && !res ? <Loading label="向 GitHub 查詢" /> : !res ? !error && <Empty title="選好條件後按查詢" /> : !res.items.length ? <Empty title="沒有符合的專案">可以放寬時間或最低 Stars。</Empty> : <>
        <p className="text-[13px] text-muted">{RANGE[asked.days]}建立，共 {res.total.toLocaleString('en-US')} 個 · 查詢時間 {time(res.fetchedAt)}{res.incomplete && ' · GitHub 沒有查完，結果可能不完整'}</p>
        <ol className="divide-y divide-line">{res.items.map((it, i) => { const have = repos.some((r) => r.githubId === it.githubId); return (
          <li key={it.githubId} className="flex gap-3 py-3"><span className="w-6 shrink-0 text-right text-sm text-muted tabular-nums">{(res.page - 1) * 20 + i + 1}</span>
            <div className="min-w-0 flex-1"><a className="font-mono text-sm font-semibold break-all hover:text-brand-ink" href={`https://github.com/${it.fullName}`} target="_blank" rel="noopener noreferrer">{it.fullName}</a>
              <p className="line-clamp-2 text-sm text-muted">{it.description}</p><p className="text-[12px] text-muted">{formatNum(it.stars)} Stars · {it.language ?? '語言未知'} · 建立於 {new Date(it.createdAt).toLocaleDateString('zh-TW')}</p></div>
            <Button size="sm" className="shrink-0 self-start" disabled={have || adding !== null} onClick={async () => { setAdding(it.githubId); await add(it.fullName); setAdding(null); }}>{have ? '已追蹤' : adding === it.githubId ? '加入中…' : '追蹤'}</Button></li>); })}</ol>
        {last > 1 && <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" disabled={busy || res.page <= 1} onClick={() => go(asked, res.page - 1)}>上一頁</Button>第 {res.page} / {last} 頁<Button size="sm" disabled={busy || res.page >= last} onClick={() => go(asked, res.page + 1)}>下一頁</Button></div>}
      </>}
    </Card>
  );
}
