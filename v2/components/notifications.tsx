'use client';
import { useState } from 'react';
import { api } from '../lib/api';
import { useStore } from './store';
import { Badge, Button, Card, Empty, Hint, Input, Title, cn, time } from './ui';

const KIND: Record<string, string> = { release: '新版本', archived: '封存', stars: '異常成長', imported: '從備份匯入' };
export function Notifications() {
  const { notices, prefs, setPrefs, run, repos, open, say } = useStore();
  const [threshold, setThreshold] = useState(String(prefs.notifyThreshold));
  const read = (body: object) => run(() => api('/api/notifications', { method: 'PATCH', json: body }));
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Title className="mr-auto">站內通知</Title><Button size="sm" disabled={!notices.some((n) => !n.readAt)} onClick={() => read({ all: true })}>全部標成已讀</Button></div>
      <Hint>按「立即同步」時才會檢查新版本、封存和 Stars 大量增加。網站不會自己在背景監控，也不會寄信或傳訊息。</Hint>
      <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={(e) => { e.preventDefault(); const n = Number(threshold); if (!Number.isSafeInteger(n) || n < 1) return say('warn', '請輸入 1 以上的整數'); setPrefs({ notifyThreshold: n }); say('ok', `一天增加 ${n} 個 Stars 以上會通知`); }}>
        <label className="flex items-center gap-2">一天增加多少 Stars 才通知<Input type="number" inputMode="numeric" min={1} className="w-24" value={threshold} onChange={(e) => setThreshold(e.target.value)} /></label><Button size="sm" type="submit">儲存</Button>
      </form>
      {!notices.length ? <Empty title="還沒有通知" /> : <ul className="divide-y divide-line">{notices.map((n) => (
        <li key={n.id} className="flex items-start gap-3 py-3"><span aria-label={n.readAt ? '已讀' : '未讀'} className={cn('mt-1.5 size-2 shrink-0 rounded-full', n.readAt ? 'bg-line-strong' : 'bg-brand')} />
          <div className="min-w-0 flex-1"><p className={cn('text-sm break-words', !n.readAt && 'font-semibold')}>{n.title}</p><p className="text-sm text-muted break-words">{n.body}</p>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-muted"><Badge>{KIND[n.kind]}</Badge>{time(n.createdAt)}{n.repoId && repos.some((r) => r.id === n.repoId) && <button className="font-semibold text-brand-ink" onClick={() => open(n.repoId)}>看專案</button>}</p></div>
          {!n.readAt && <Button size="sm" onClick={() => read({ ids: [n.id] })}>已讀</Button>}</li>))}</ul>}
    </Card>
  );
}
