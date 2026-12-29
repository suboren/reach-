// 瀏覽器呼叫後端 API 的唯一入口，也是 Refine 的資料來源。
import type { BaseRecord, DataProvider } from '@refinedev/core';

export class RequestError extends Error {
  status: number; code: string; retryAt: string | null; requestId: string | null;
  constructor(status: number, code: string, message: string, retryAt: string | null = null, requestId: string | null = null) {
    super(message); this.status = status; this.code = code; this.retryAt = retryAt; this.requestId = requestId;
  }
}
export async function api<T>(path: string, init: { method?: string; json?: unknown; body?: BodyInit; type?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, { method: init.method ?? 'GET', cache: 'no-store', body: init.body ?? (init.json === undefined ? undefined : JSON.stringify(init.json)),
      headers: init.body || init.json !== undefined ? { 'Content-Type': init.type ?? 'application/json' } : undefined });
  } catch { throw new RequestError(0, 'offline', '連不到網站，請檢查網路'); }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event('repopulse:signed-out'));
    throw new RequestError(res.status, data?.error?.code ?? 'unknown', data?.error?.message ?? `發生錯誤（${res.status}）`, data?.error?.retryAt ?? null, data?.requestId ?? null);
  }
  return data as T;
}
const LIST_KEY: Record<string, string> = { repos: 'repos', workspaces: 'workspaces', notifications: 'items' };
const unsupported = () => Promise.reject(new Error('not supported'));
export const dataProvider: DataProvider = {
  getApiUrl: () => '/api',
  getList: async <T extends BaseRecord>({ resource }: { resource: string }) => {
    const data = (await api<Record<string, T[]>>(`/api/${resource}`))[LIST_KEY[resource]!] ?? [];
    return { data, total: data.length };
  },
  getOne: async <T extends BaseRecord>({ resource, id }: { resource: string; id: string | number }) => ({ data: (await api<{ repo: T }>(`/api/${resource}/${id}`)).repo }),
  create: async ({ resource, variables }) => ({ data: await api(`/api/${resource}`, { method: 'POST', json: variables }) }),
  update: async ({ resource, id, variables }) => ({ data: await api(`/api/${resource}/${id}`, { method: 'PATCH', json: variables }) }),
  deleteOne: async ({ resource, id }) => ({ data: await api(`/api/${resource}/${id}`, { method: 'DELETE' }) }),
  custom: async ({ url, method, payload }) => ({ data: await api(url, { method: method.toUpperCase(), json: payload }) }),
  getMany: unsupported,
};
