import { rpc } from '../../../../lib/db.ts';
import { badRequest, body, notFound, only, route, uuid } from '../../../../lib/http.ts';

type P = { id: string };
export const PATCH = route<P>({}, async ({ req, uid, params }) => {
  const id = uuid(params.id), b = await body(req);
  only(b, ['name']);
  if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 120) throw badRequest('名稱要 1 到 120 字');
  if (!await rpc<boolean>('rp_rename_workspace', { p_owner: uid, p_id: id, p_name: b.name })) throw notFound();
  return { ok: true };
});
// 只刪工作區和關聯，追蹤的專案不受影響。
export const DELETE = route<P>({}, async ({ uid, params }) => {
  if (!await rpc<boolean>('rp_delete_workspace', { p_owner: uid, p_id: uuid(params.id) })) throw notFound();
  return { ok: true };
});
