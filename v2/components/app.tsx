'use client';
import { Refine } from '@refinedev/core';
import { BarChart3, Bell, CircleCheck, Compass, GitCompareArrows, LayoutDashboard, LogOut, Menu, Moon, RefreshCw, Settings, Sun, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { api, dataProvider } from '../lib/api';
import { Compare } from './compare';
import { Detail } from './detail';
import { Explore } from './explore';
import { Notifications } from './notifications';
import { Overview } from './overview';
import { SettingsPage } from './settings';
import { StoreProvider, useStore } from './store';
import { Trends } from './trends';
import { Badge, Button, Card, Hint, Loading, cn, time } from './ui';

type Me = { state: 'ready' | 'not_allowed' | 'signed_out' | 'unavailable'; userId?: string; name?: string | null };
const Logo = () => <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand font-bold text-white">R</span>;

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    const load = () => api<Me>('/api/me').then(setMe, () => setMe({ state: 'unavailable' }));
    void load();
    const out = () => setMe({ state: 'signed_out' });
    window.addEventListener('repopulse:signed-out', out);
    return () => window.removeEventListener('repopulse:signed-out', out);
  }, []);
  if (!me) return <Loading label="確認登入狀態" />;
  if (me.state !== 'ready') return <Gate me={me} />;
  return (
    <Refine dataProvider={dataProvider} resources={[{ name: 'repos' }, { name: 'workspaces' }, { name: 'notifications' }]} options={{ disableTelemetry: true, disableRouteChangeHandler: true }}>
      <StoreProvider><Shell name={me.name ?? null} /></StoreProvider>
    </Refine>
  );
}

const Logout = ({ children }: { children: ReactNode }) => <form action="/auth/logout" method="post">{children}</form>;

function Gate({ me }: { me: Me }) {
  const [error, setError] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const failed = useSyncExternalStore(() => () => {}, () => new URLSearchParams(location.search).get('auth') === 'failed', () => false);
  const login = async () => {
    setBusy(true); setError(null);
    try { location.assign((await api<{ url: string }>('/auth/login', { method: 'POST' })).url); } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 p-5">
      <div className="flex items-center gap-3"><Logo /><div><h1 className="text-xl font-bold">RepoPulse V2.0</h1><p className="text-sm text-muted">GitHub 專案追蹤</p></div></div>
      <Card className="space-y-4">
        {me.state === 'signed_out' && <>
          <p>用 GitHub 登入後，你的清單和歷史會存在雲端，手機和電腦看到的都一樣。</p>
          <Button variant="primary" className="w-full" onClick={login} disabled={busy}>{busy ? '前往 GitHub…' : '用 GitHub 登入'}</Button>
          <Hint>只會讀取你的 GitHub 名稱和 email 來確認身分，不會取得你的私人專案。</Hint>
          {(error || failed) && <p role="alert" className="text-sm text-danger">{error ?? '登入沒有完成，請再試一次。'}</p>}
        </>}
        {me.state === 'not_allowed' && <>
          <p className="font-semibold">已經登入，但這個帳號還沒有使用權限。</p>
          <p className="text-sm">把下面這串識別碼加進網站的允許名單，重新部署後就能使用。</p>
          <code className="block rounded-lg bg-surface-2 p-3 font-mono text-sm break-all">{me.userId}</code>
          <div className="flex gap-2"><Button onClick={() => navigator.clipboard.writeText(me.userId!)}>複製識別碼</Button><Logout><Button type="submit" variant="ghost">登出</Button></Logout></div>
        </>}
        {me.state === 'unavailable' && <><p className="font-semibold">現在連不到登入服務。</p><p className="text-sm text-muted">你的資料沒有受影響，請稍後再試。</p><Button onClick={() => location.reload()}>再試一次</Button></>}
      </Card>
    </main>
  );
}

const TABS = [
  ['overview', '總覽', LayoutDashboard, Overview], ['trends', '趨勢分析', BarChart3, Trends], ['compare', '多專案比較', GitCompareArrows, Compare],
  ['explore', '探索', Compass, Explore], ['notify', '通知', Bell, Notifications], ['settings', '工作區 / 設定', Settings, SettingsPage],
] as const;
const subscribe = (f: () => void) => { window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); };

function Shell({ name }: { name: string | null }) {
  const s = useStore();
  const hash = useSyncExternalStore(subscribe, () => location.hash.slice(1), () => '');
  const [menu, setMenu] = useState(false);
  const tab = TABS.find((t) => t[0] === hash) ?? TABS[0], Page = tab[3];
  const unread = s.notices.filter((n) => !n.readAt).length;
  const lastOk = s.repos.map((r) => r.lastSuccessAt).filter((x): x is string => !!x).sort((a, b) => Date.parse(a) - Date.parse(b)).pop();
  const dark = useSyncExternalStore((f) => { const o = new MutationObserver(f); o.observe(document.documentElement, { attributeFilter: ['data-theme'] }); return () => o.disconnect(); }, () => document.documentElement.dataset.theme === 'dark', () => false);
  const nav = (
    <nav aria-label="主要功能" className="space-y-1">
      {TABS.map(([id, label, Icon]) => (
        <a key={id} href={`#${id}`} onClick={() => setMenu(false)} aria-current={tab[0] === id ? 'page' : undefined}
          className={cn('flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-semibold', tab[0] === id ? 'bg-brand text-white' : 'text-muted hover:bg-surface-2 hover:text-ink')}>
          <Icon className="size-[18px]" aria-hidden />{label}
          {id === 'notify' && unread > 0 && <Badge tone="cache" className="ml-auto" aria-label={`${unread} 則未讀`}>{unread}</Badge>}
        </a>
      ))}
    </nav>
  );
  const account = (
    <div className="flex items-center gap-2 border-t border-line pt-3">
      <span className="min-w-0 flex-1 truncate text-[13px] text-muted">{name ? `@${name}` : '已登入'}</span>
      <Logout><Button type="submit" variant="ghost" size="sm"><LogOut className="size-4" aria-hidden />登出</Button></Logout>
    </div>
  );
  return (
    <div className="lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col gap-5 border-r border-line bg-surface p-4 lg:flex">
        <div className="flex items-center gap-3"><Logo /><p className="font-bold">RepoPulse V2.0</p></div>
        <div className="flex-1">{nav}</div>{account}
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 border-b border-line bg-surface">
          <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-2.5 sm:px-6">
            <Button variant="ghost" size="icon" className="-ml-2 lg:hidden" aria-label="選單" aria-expanded={menu} onClick={() => setMenu(!menu)}>
              {menu ? <X className="size-5" /> : <Menu className="size-5" />}{!menu && unread > 0 && <span className="absolute mt-[-18px] ml-[18px] size-2 rounded-full bg-amber-500" />}
            </Button>
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-bold">{tab[1]}</h1>
              <p className="truncate text-[12px] text-muted">{s.progress ? `同步中 ${s.progress.done + 1}/${s.progress.total}：${s.progress.name}` : `最後成功同步：${time(lastOk)}`}</p>
            </div>
            <Button variant="ghost" size="icon" aria-label={dark ? '改成淺色' : '改成深色'} onClick={() => s.setPrefs({ theme: dark ? 'light' : 'dark' })}>{dark ? <Sun className="size-5" /> : <Moon className="size-5" />}</Button>
            <Button variant="primary" onClick={() => s.sync(s.repos, '同步')} disabled={!!s.progress || !s.repos.length}>
              <RefreshCw className={cn('size-4', s.progress && 'animate-spin')} aria-hidden />{s.progress ? '同步中' : '立即同步'}
            </Button>
          </div>
          {menu && <div className="space-y-3 border-t border-line p-4 lg:hidden">{nav}{account}</div>}
        </header>
        <main className="mx-auto max-w-6xl space-y-4 px-4 py-5 pb-28 sm:px-6">
          {s.failed && !s.repos.length ? <Card className="space-y-3"><p className="font-semibold">讀不到你的清單</p><p className="text-sm text-muted">{s.failed}</p><Button onClick={() => s.reload()}>再試一次</Button></Card>
            : s.loading ? <Loading label="讀取你的清單" /> : <Page />}
        </main>
      </div>
      <Detail key={s.detail ?? 'none'} />
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4" aria-live="polite">
        {s.toasts.map((t) => (
          <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex w-full max-w-lg items-start gap-2.5 rounded-xl border border-line-strong bg-surface p-3 text-sm shadow-lg">
            {t.tone === 'ok' ? <CircleCheck className="mt-0.5 size-[18px] shrink-0 text-live" aria-label="成功" /> : <TriangleAlert className={cn('mt-0.5 size-[18px] shrink-0', t.tone === 'warn' ? 'text-cache' : 'text-danger')} aria-label={t.tone === 'warn' ? '注意' : '錯誤'} />}
            <p className="min-w-0 flex-1 break-words">{t.text}</p>
            <button aria-label="關閉訊息" onClick={() => s.dismiss(t.id)} className="text-muted"><X className="size-4" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}
