import { DbError, rpc } from '../../../../lib/db.ts';
import { cleanTags, isUuid } from '../../../../lib/domain.ts';
import { badRequest, body, notFound, only, route, uuid } from '../../../../lib/http.ts';

type P = { id: string };
export const GET = route<P>({}, async ({ uid, params }) => {
  const repo = await rpc('rp_get_repo', { p_owner: uid, p_repo: uuid(params.id) });
  if (!repo) throw notFound();
  return { repo };
});
export const PATCH = route<P>({}, async ({ req, uid, params }) => {
  const id = uuid(params.id), b = await body(req);
  only(b, ['favorite', 'pinned', 'tags', 'workspaceIds']);
  if (!Object.keys(b).length) throw badRequest('沒有要更改的內容');
  for (const k of ['favorite', 'pinned']) if (b[k] !== undefined && typeof b[k] !== 'boolean') throw badRequest(`${k} 格式錯誤`);
  const tags = b.tags === undefined ? null : cleanTags(b.tags);
  if (b.tags !== undefined && !tags) throw badRequest('標籤最多 20 個，每個最多 40 字');
  const ws = b.workspaceIds;
  if (ws !== undefined && !(Array.isArray(ws) && ws.length <= 50 && ws.every(isUuid))) throw badRequest('工作區格式錯誤');
  const ok = await rpc<boolean>('rp_patch_repo', { p_owner: uid, p_repo: id, p_favorite: b.favorite ?? null, p_pinned: b.pinned ?? null, p_tags: tags, p_workspaces: ws ?? null })
    .catch((e) => { throw e instanceof DbError && e.code === 'P0002' ? badRequest('找不到這個工作區') : e; });
  if (!ok) throw notFound();
  return { ok };
});
// 軟移除：歷史快照保留，重新追蹤時會接回來。
export const DELETE = route<P>({}, async ({ uid, params }) => {
  if (!await rpc<boolean>('rp_remove_repo', { p_owner: uid, p_repo: uuid(params.id) })) throw notFound();
  return { ok: true };
});
