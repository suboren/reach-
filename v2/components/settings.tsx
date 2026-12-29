'use client';
import { Download, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../lib/api';
import type { Preview } from '../lib/backup';
import { explain, useStore } from './store';
import { Badge, Button, Card, Empty, Hint, Input, LinkButton, Title, reasonText, time } from './ui';

type Job = { jobId: string; status: 'previewed' | 'partial' | 'committed'; committedAt: string | null; preview: Preview; repos: { waiting: number; verified: number; pending: number; applied: number };
  pendingRepos: { fullName: string; reason: string | null }[] };
type Done = Job & { result: { reposAdded: number; reposMerged: number; snapshotsAdded: number; snapshotsAlreadyThere: number; workspacesAdded: number; notificationsAdded: number }; stopped: { reason: string; retryAt: string | null } | null; more: boolean };

async function upload(file: File): Promise<Job> {
  if (file.size > 5 * 1024 * 1024) throw new Error('備份檔超過 5 MB');
  // 主機單次上傳上限比備份檔上限小，所以先在瀏覽器壓縮。
  if (typeof CompressionStream === 'undefined') return api<Job>('/api/import/preview', { method: 'POST', body: file, type: 'application/json' });
  const zipped = await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob();
  return api<Job>('/api/import/preview', { method: 'POST', body: zipped, type: 'application/gzip' });
}
function Import() {
  const { reload, say } = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [job, setJob] = useState<Job | null>(null), [total, setTotal] = useState<Done['result'] | null>(null), [stopped, setStopped] = useState<Done['stopped']>(null), [busy, setBusy] = useState(''), [error, setError] = useState('');
  const pick = async (file: File | undefined) => {
    if (!file) return;
    setJob(null); setTotal(null); setStopped(null); setError(''); setBusy('檢查檔案');
    try { setJob(await upload(file)); } catch (e) { setError(e instanceof Error && e.constructor === Error ? e.message : explain(e)); }
    setBusy(''); if (input.current) input.current.value = '';
  };
  const commit = async (retryPending: boolean) => {
    if (!job) return;
    setError(''); setStopped(null);
    const sum = { reposAdded: 0, reposMerged: 0, snapshotsAdded: 0, snapshotsAlreadyThere: 0, workspacesAdded: 0, notificationsAdded: 0 };
    try {
      for (let more = true, first = true; more; first = false) {
        setBusy('向 GitHub 核對並寫入');
        const d = await api<Done>('/api/import/commit', { method: 'POST', json: { jobId: job.jobId, retryPending: retryPending && first } });
        for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += d.result[k];
        setJob(d); setTotal({ ...sum }); setStopped(d.stopped); more = d.more;
      }
      say('ok', `匯入完成：新增 ${sum.reposAdded} 個專案、${sum.snapshotsAdded} 筆歷史`);
    } catch (e) { setError(explain(e)); }
    setBusy(''); await reload();
  };
  const p = job?.preview, left = job ? job.repos.waiting + job.repos.pending : 0;
  return (
    <Card className="space-y-4">
      <div><Title>匯入 V1.1 的備份</Title><Hint>到原本的 RepoPulse 網站，在「工作區 / 設定」按「匯出 JSON 備份」，再把那個檔案選進來。會先給你看內容，按下匯入才會寫入。現有資料只會合併，不會被蓋掉。</Hint></div>
      <input ref={input} type="file" accept="application/json,.json" className="sr-only" id="backup" aria-label="備份檔" onChange={(e) => pick(e.target.files?.[0])} />
      <Button onClick={() => input.current?.click()} disabled={!!busy}><Upload className="size-4" aria-hidden />選擇備份檔</Button>
      {busy && <p role="status" className="text-sm text-muted">{busy}…</p>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {job && p && <div className="space-y-3 rounded-xl border border-line p-4">
        <p className="font-semibold">{job.status === 'committed' ? '這份備份已經全部匯入' : job.status === 'partial' ? '這份備份匯入了一部分' : '這份備份裡有'}</p>
        <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">{([['專案', p.counts.repos], ['歷史', p.counts.snapshots], ['工作區', p.counts.workspaces], ['通知', p.counts.notifications]] as const).map(([k, v]) => <li key={k} className="flex justify-between gap-2 sm:block"><span className="text-muted">{k}</span> <span className="font-semibold tabular-nums">{v}</span></li>)}</ul>
        {p.exportedAt && <p className="text-[13px] text-muted">備份時間 {time(p.exportedAt)}</p>}
        {(p.rejectedTotal > 0 || p.clearedFields > 0) && <details><summary className="text-sm font-semibold text-cache">有 {p.rejectedTotal + p.clearedFields} 項不會匯入</summary>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-[13px]">{p.rejected.map((r, i) => <li key={i}><Badge>{r.kind}</Badge> <span className="break-all">{r.name}</span>：{r.reason}</li>)}
            {p.rejectedTotal > p.rejected.length && <li className="text-muted">還有 {p.rejectedTotal - p.rejected.length} 項</li>}{p.clearedFields > 0 && <li>{p.clearedFields} 個數值格式無效，會留空</li>}</ul></details>}
        <Hint>匯入的數字會標成「匯入」，因為那是檔案裡寫的，不是這個網站自己向 GitHub 查到的。</Hint>
        {total && <p className="text-sm">新增專案 {total.reposAdded}、合併 {total.reposMerged}，新增歷史 {total.snapshotsAdded}{total.snapshotsAlreadyThere > 0 && `（另外 ${total.snapshotsAlreadyThere} 筆本來就有）`}，工作區 {total.workspacesAdded}，通知 {total.notificationsAdded}。</p>}
        {job.status !== 'previewed' && left > 0 && <div className="text-sm"><p className="font-semibold">還有 {left} 個專案沒匯入</p><ul className="text-[13px] text-muted">{job.pendingRepos.slice(0, 20).map((r) => <li key={r.fullName}><span className="font-mono break-all">{r.fullName}</span>：{r.reason ? reasonText(r.reason) : '還沒核對'}</li>)}</ul></div>}
        {stopped && <p className="text-sm text-cache">{reasonText(stopped.reason)}{stopped.retryAt && `，${time(stopped.retryAt)} 之後再按一次就會接著做`}</p>}
        {job.status === 'previewed' && <Button variant="primary" disabled={!!busy} onClick={() => commit(false)}>確認匯入</Button>}
        {job.status === 'partial' && <Button variant="primary" disabled={!!busy} onClick={() => commit(true)}>繼續匯入剩下的</Button>}
      </div>}
    </Card>
  );
}
function Workspaces() {
  const { workspaces, run } = useStore();
  const [name, setName] = useState('');
  return (
    <Card className="space-y-4"><Title>工作區</Title>
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (name.trim() && await run(() => api('/api/workspaces', { method: 'POST', json: { name } }), `已建立 ${name.trim()}`)) setName(''); }}>
        <Input className="min-w-0 flex-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="新工作區名稱" aria-label="新工作區名稱" maxLength={120} /><Button type="submit" variant="primary" disabled={!name.trim()}>建立</Button></form>
      {!workspaces.length ? <Empty title="還沒有工作區">可以用來分組，例如 AI、醫學研究、量化交易。</Empty> : <ul className="divide-y divide-line">{workspaces.map((w) => (
        <li key={w.id} className="flex flex-wrap items-center gap-2 py-2.5"><span className="min-w-0 flex-1 font-semibold break-words">{w.name} <span className="text-[13px] font-normal text-muted">{w.repoCount} 個專案</span></span>
          <Button size="sm" onClick={() => { const n = prompt('新的名稱', w.name); if (n?.trim() && n.trim() !== w.name) void run(() => api(`/api/workspaces/${w.id}`, { method: 'PATCH', json: { name: n } }), '已改名'); }}>改名</Button>
          <Button size="sm" variant="danger" onClick={() => { if (confirm(`刪除工作區「${w.name}」？\n裡面的專案不會被刪除。`)) void run(() => api(`/api/workspaces/${w.id}`, { method: 'DELETE' }), `已刪除 ${w.name}，專案都還在`); }}>刪除</Button></li>))}</ul>}
    </Card>
  );
}
export function SettingsPage() {
  const { prefs, setPrefs } = useStore();
  const file = (format: string, label: string) => <LinkButton href={`/api/export?format=${format}`} download><Download className="size-4" aria-hidden />{label}</LinkButton>;
  return (
    <>
      <Workspaces /><Import />
      <Card className="space-y-3"><Title>匯出與備份</Title><div className="flex flex-wrap gap-2">{file('json', 'JSON 完整備份')}{file('repos', '清單 CSV')}{file('history', '歷史 CSV')}</div>
        <Hint>JSON 備份可以再匯入這裡，也可以放回原本的 V1.1 網站。CSV 可以用 Excel 開。</Hint></Card>
      <Card className="space-y-3"><Title>同步</Title><p className="text-sm">目前只有手動同步。按「立即同步」才會向 GitHub 查詢，關掉網頁後不會自己更新。</p></Card>
      <Card className="space-y-3"><Title>外觀</Title><div className="flex flex-wrap gap-2" role="group" aria-label="外觀">{([['system', '跟著裝置'], ['light', '淺色'], ['dark', '深色']] as const).map(([v, l]) => <Button key={v} variant={(prefs.theme ?? 'system') === v ? 'on' : 'default'} aria-pressed={(prefs.theme ?? 'system') === v} onClick={() => setPrefs({ theme: v })}>{l}</Button>)}</div></Card>
    </>
  );
}
