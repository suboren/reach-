import { rpc } from '../../../lib/db.ts';
import { repoName } from '../../../lib/domain.ts';
import { GitHub } from '../../../lib/github.ts';
import { ApiError, badRequest, body, only, route } from '../../../lib/http.ts';
import { syncRepo } from '../../../lib/sync.ts';

export const maxDuration = 60;
export const GET = route({}, async ({ uid }) => ({ repos: await rpc('rp_list_repos', { p_owner: uid }) }));

export const POST = route({ limit: 'github' }, async ({ req, uid }) => {
  const b = await body(req);
  only(b, ['name']);
  const name = repoName(b.name);
  if (!name) throw badRequest('請輸入 owner/repo 或 GitHub 網址');
  const raw = await new GitHub(rpc).repo(name);
  const { stars: _s, forks: _f, openIssuesTotal: _o, ...row } = raw;
  const added = await rpc<{ state: 'added' | 'restored' | 'exists' | 'limit'; id: string; fullName: string }>('rp_add_repo', { p_owner: uid, p_raw: row });
  if (added.state === 'limit') throw new ApiError(409, 'repo_limit', '最多追蹤 200 個專案');
  if (added.state === 'exists') throw new ApiError(409, 'already_tracked', `${added.fullName} 已經在清單裡`, { id: added.id });
  return Response.json({ ...added, sync: await syncRepo(rpc, uid, added.id, raw) }, { status: 201 });
});
