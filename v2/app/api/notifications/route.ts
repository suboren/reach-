import { rpc } from '../../../lib/db.ts';
import { isUuid } from '../../../lib/domain.ts';
import { badRequest, body, only, route } from '../../../lib/http.ts';

export const GET = route({}, ({ uid }) => rpc('rp_list_notifications', { p_owner: uid }));
export const PATCH = route({}, async ({ req, uid }) => {
  const b = await body(req);
  only(b, ['ids', 'all']);
  const ids = b.ids;
  if (b.all !== true && !(Array.isArray(ids) && ids.length > 0 && ids.length <= 200 && ids.every(isUuid))) throw badRequest('請指定要標成已讀的通知');
  return { updated: await rpc<number>('rp_read_notifications', { p_owner: uid, p_ids: b.all === true ? null : ids }) };
});
