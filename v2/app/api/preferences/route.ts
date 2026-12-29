import { rpc } from '../../../lib/db.ts';
import { badPreference } from '../../../lib/domain.ts';
import { badRequest, body, route } from '../../../lib/http.ts';

export const GET = route({}, async ({ uid }) => ({ preferences: await rpc('rp_get_preferences', { p_owner: uid }) }));
export const PATCH = route({}, async ({ req, uid }) => {
  const b = await body(req), bad = badPreference(b);
  if (bad) throw badRequest(`設定值錯誤：${bad.slice(0, 40)}`);
  return { preferences: await rpc('rp_patch_preferences', { p_owner: uid, p_patch: b }) };
});
