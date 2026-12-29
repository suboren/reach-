import { rpc } from '../../../lib/db.ts';
import { ApiError, badRequest, body, only, route } from '../../../lib/http.ts';

export const GET = route({}, async ({ uid }) => ({ workspaces: await rpc('rp_list_workspaces', { p_owner: uid }) }));
export const POST = route({}, async ({ req, uid }) => {
  const b = await body(req);
  only(b, ['name']);
  if (typeof b.name !== 'string' || !b.name.trim() || b.name.trim().length > 120) throw badRequest('名稱要 1 到 120 字');
  const r = await rpc<{ state: string; id: string }>('rp_create_workspace', { p_owner: uid, p_name: b.name });
  if (r.state === 'limit') throw new ApiError(409, 'workspace_limit', '最多 50 個工作區');
  return Response.json({ id: r.id }, { status: 201 });
});
