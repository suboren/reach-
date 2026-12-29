import { rpc } from '../../../lib/db.ts';
import { exploreQuery, isCount, isDate, repoName } from '../../../lib/domain.ts';
import { GitHub } from '../../../lib/github.ts';
import { badRequest, route } from '../../../lib/http.ts';

export const GET = route({ limit: 'explore' }, async ({ url }) => {
  const q = url.searchParams, days = Number(q.get('days') ?? 7), minStars = Number(q.get('minStars') ?? 50), page = Number(q.get('page') ?? 1);
  if (![1, 7, 30].includes(days) || !isCount(minStars) || ![1, 2, 3, 4, 5].includes(page)) throw badRequest('查詢條件錯誤');
  const query = exploreQuery({ days, minStars, topic: q.get('topic') ?? '', lang: q.get('lang') ?? '' });
  const r = await new GitHub(rpc).get(`/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=20&page=${page}`, (b) => {
    const d = b as { total_count?: unknown; incomplete_results?: unknown; items?: unknown };
    if (!isCount(d.total_count) || !Array.isArray(d.items)) throw new Error('bad search');
    return { total: d.total_count, incomplete: d.incomplete_results !== false, items: d.items.flatMap((i) =>
      i?.private === false && repoName(i.full_name) === i.full_name && isCount(i.stargazers_count) && isDate(i.created_at)
        ? [{ githubId: i.id, fullName: i.full_name, description: typeof i.description === 'string' ? i.description.slice(0, 500) : null,
          language: typeof i.language === 'string' ? i.language : null, stars: i.stargazers_count, createdAt: i.created_at }] : []) };
  }, 'search');
  return { ...r, page, fetchedAt: new Date().toISOString() };
});
