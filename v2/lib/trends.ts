import 'server-only';
import { rpc } from './db.ts';
import { COUNT_KEYS, isDate } from './domain.ts';
import { badRequest } from './http.ts';

export async function trends(uid: string, repo: string | null, url: URL) {
  const q = url.searchParams, metric = q.get('metric') ?? 'stars', days = Number(q.get('days') ?? 30);
  if (!(COUNT_KEYS as readonly string[]).includes(metric)) throw badRequest('指標錯誤');
  const to = q.get('to') ?? new Date().toISOString();
  if (!isDate(to) || (q.has('from') && !isDate(q.get('from'))) || (!q.has('from') && ![7, 30, 90, 365].includes(days))) throw badRequest('時間範圍錯誤');
  const from = q.get('from') ?? new Date(Date.parse(to) - days * 86400000).toISOString();
  if (Date.parse(from) >= Date.parse(to) || Date.parse(to) - Date.parse(from) > 366 * 86400000) throw badRequest('時間範圍最多一年');
  return { metric, from, to, series: await rpc<unknown[]>('rp_trends', { p_owner: uid, p_repo: repo, p_metric: metric, p_from: from, p_to: to }) };
}
