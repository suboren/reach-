'use client';
import { useCustom, useInvalidate, useList } from '@refinedev/core';
import type { BaseRecord } from '@refinedev/core';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RequestError, api } from '../lib/api';
import type { Preferences, Repo } from '../lib/domain';

export type Workspace = { id: string; name: string; repoCount: number };
export type Notice = { id: string; repoId: string | null; kind: string; title: string; body: string; createdAt: string; readAt: string | null };
export type Toast = { id: number; tone: 'ok' | 'warn' | 'error'; text: string };
type Store = {
  repos: Repo[]; workspaces: Workspace[]; notices: Notice[]; loading: boolean; failed: string | null; reload: () => Promise<void>;
  prefs: Required<Omit<Preferences, 'theme'>> & Pick<Preferences, 'theme'>; setPrefs: (p: Preferences) => void;
  say: (tone: Toast['tone'], text: string) => void; toasts: Toast[]; dismiss: (id: number) => void;
  run: <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined>;
  sync: (list: Repo[], label: string) => Promise<void>; progress: { done: number; total: number; name: string } | null;
  add: (name: string) => Promise<boolean>; patch: (id: string, p: Partial<Pick<Repo, 'favorite' | 'pinned' | 'tags' | 'workspaceIds'>>) => Promise<unknown>;
  detail: string | null; open: (id: string | null) => void; version: number;
  compare: string[]; toggleCompare: (id: string) => void;
};
const Ctx = createContext<Store | null>(null);
export const useStore = () => useContext(Ctx)!;

const DEFAULTS = { sort: 'pinned', favOnly: false, trendRange: 30, trendMetric: 'stars', notifyThreshold: 100 } as const;
const clock = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }) : null);
export const explain = (e: unknown) => {
  if (!(e instanceof RequestError)) return '發生錯誤，請再試一次';
  const at = clock(e.retryAt);
  return e.message + (at ? `（${at} 之後可以再試）` : '') + (e.status >= 500 && e.requestId ? `（代碼 ${e.requestId.slice(0, 8)}）` : '');
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const list = { pagination: { mode: 'off' as const }, queryOptions: { refetchOnWindowFocus: true, retry: false } };
  const repos = useList<Repo & BaseRecord>({ resource: 'repos', ...list });
  const workspaces = useList<Workspace & BaseRecord>({ resource: 'workspaces', ...list });
  const notices = useList<Notice & BaseRecord>({ resource: 'notifications', ...list });
  const saved = useCustom<{ preferences: Preferences }>({ url: '/api/preferences', method: 'get', queryOptions: { retry: false } });
  const invalidate = useInvalidate();
  const [local, setLocal] = useState<Preferences>({}), [toasts, setToasts] = useState<Toast[]>([]), [progress, setProgress] = useState<Store['progress']>(null);
  const [detail, setDetail] = useState<string | null>(null), [compare, setCompare] = useState<string[]>([]), [version, setVersion] = useState(0);
  const nextId = useRef(1), busy = useRef(false);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const say = useCallback((tone: Toast['tone'], text: string) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-2), { id, tone, text }]);
    setTimeout(() => dismiss(id), tone === 'ok' ? 5000 : 12000);
  }, [dismiss]);
  const reload = useCallback(async () => {
    await Promise.all(['repos', 'workspaces', 'notifications'].map((resource) => invalidate({ resource, invalidates: ['list'] })));
    setVersion((v) => v + 1);
  }, [invalidate]);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string) => {
    try { const r = await fn(); if (ok) say('ok', ok); await reload(); return r; } catch (e) { say('error', explain(e)); await reload(); return undefined; }
  }, [reload, say]);

  const server = saved.result?.data?.preferences;
  const prefs = useMemo(() => ({ ...DEFAULTS, ...server, ...local }), [server, local]);
  const setPrefs = useCallback((p: Preferences) => {
    setLocal((l) => ({ ...l, ...p }));
    api('/api/preferences', { method: 'PATCH', json: p }).catch((e) => say('error', '設定沒有存到雲端：' + explain(e)));
  }, [say]);

  const sync = useCallback(async (targets: Repo[], label: string) => {
    if (busy.current) return say('warn', '已經有同步在進行');
    if (!targets.length) return say('warn', '沒有可以同步的專案');
    busy.current = true;
    const n = { complete: 0, partial: 0, failed: 0, recent: 0 };
    let stop: unknown = null, tried = 0;
    try {
      for (const r of targets) {
        setProgress({ done: tried, total: targets.length, name: r.fullName });
        try { n[(await api<{ status: 'complete' | 'partial' }>(`/api/repos/${r.id}/sync`, { method: 'POST' })).status]++; } catch (e) {
          const code = e instanceof RequestError ? e.code : '';
          if (code === 'cooldown') n.recent++;
          else if (['rate_limited', 'too_many_requests', 'offline', 'unauthorized', 'not_allowed'].includes(code)) { stop = e; break; } else if (code !== 'not_found' && code !== 'superseded') n.failed++;
        }
        tried++;
        await reload();
      }
    } finally { busy.current = false; setProgress(null); await reload(); }
    const left = targets.length - tried;
    const parts = [`完整成功 ${n.complete}`, n.partial && `部分成功 ${n.partial}`, n.failed && `失敗 ${n.failed}`, n.recent && `一分鐘內剛同步過 ${n.recent}`, left && `未執行 ${left}`].filter(Boolean).join('、');
    say(stop || n.failed || n.partial || left ? 'warn' : 'ok', `${label}：${parts}${stop ? `。${explain(stop)}` : ''}`);
  }, [reload, say]);

  const add = useCallback(async (name: string) => {
    const r = await run(() => api<{ state: string; fullName: string; sync: { state: string; status?: string } }>('/api/repos', { method: 'POST', json: { name } }));
    if (!r) return false;
    const back = r.state === 'restored' ? '，之前的歷史也接回來了' : '';
    if (r.sync.state === 'done' && r.sync.status === 'complete') say('ok', `已加入 ${r.fullName}${back}`);
    else say('warn', `已加入 ${r.fullName}${back}，${r.sync.state === 'cooldown' ? '剛同步過，稍後可以再同步' : '部分資料還沒讀到，稍後可以再同步'}`);
    return true;
  }, [run, say]);
  const patch = useCallback((id: string, p: object) => run(() => api(`/api/repos/${id}`, { method: 'PATCH', json: p })), [run]);
  const toggleCompare = useCallback((id: string) => setCompare((c) => {
    if (c.includes(id)) return c.filter((x) => x !== id);
    if (c.length >= 5) { say('warn', '一次最多比較 5 個專案'); return c; }
    return [...c, id];
  }), [say]);

  const items = repos.result?.data;
  const value: Store = {
    repos: items ?? [], workspaces: workspaces.result?.data ?? [], notices: notices.result?.data ?? [],
    loading: repos.query.isLoading, failed: repos.query.isError ? explain(repos.query.error) : null, reload,
    prefs, setPrefs, say, toasts, dismiss, run, sync, progress, add, patch, detail, open: setDetail, version,
    compare: items ? compare.filter((id) => items.some((r) => r.id === id)) : compare, toggleCompare,
  };
  useEffect(() => {
    if (!prefs.theme) return;
    try { localStorage.setItem('repopulse.v2.theme', prefs.theme); } catch { /* 無痕模式可能不給存，不影響使用 */ }
    document.documentElement.dataset.theme = prefs.theme === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : prefs.theme;
  }, [prefs.theme]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
// 讀取單一資料並在同步後自動更新。
export function useFetch<T>(path: string | null) {
  const { version } = useStore();
  const [state, setState] = useState<{ path: string | null; data: T | null; error: string | null }>({ path: null, data: null, error: null });
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path).then((data) => { if (live) setState({ path, data, error: null }); }, (e) => { if (live) setState((s) => ({ path, data: s.path === path ? s.data : null, error: explain(e) })); });
    return () => { live = false; };
  }, [path, version]);
  const current = state.path === path;
  return { data: current ? state.data : null, error: current ? state.error : null, loading: !!path && !current };
}
