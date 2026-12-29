import { rpc } from '../../../../../lib/db.ts';
import { GitHub, UpstreamError } from '../../../../../lib/github.ts';
import { notFound, route, uuid } from '../../../../../lib/http.ts';

// 只在使用者打開時才讀，避免每次同步都多花一次額度。
export const GET = route<{ id: string }>({ limit: 'github' }, async ({ uid, params }) => {
  const repo = await rpc<{ fullName: string } | null>('rp_get_repo', { p_owner: uid, p_repo: uuid(params.id) });
  if (!repo) throw notFound();
  try {
    const text = await new GitHub(rpc).get(`/repos/${repo.fullName}/readme`, (b) => {
      const d = b as { encoding?: unknown; content?: unknown };
      if (d.encoding !== 'base64' || typeof d.content !== 'string') throw new Error('bad readme');
      return Buffer.from(d.content, 'base64').toString('utf8').replace(/\u0000/g, '').slice(0, 60000);
    });
    return { text, fetchedAt: new Date().toISOString() };
  } catch (e) {
    if (e instanceof UpstreamError && e.code === 'not_found') return { text: null, fetchedAt: new Date().toISOString() };
    throw e;
  }
});
