import { notFound, route, uuid } from '../../../../../lib/http.ts';
import { trends } from '../../../../../lib/trends.ts';

export const GET = route<{ id: string }>({}, async ({ uid, params, url }) => {
  const t = await trends(uid, uuid(params.id), url);
  if (!t.series.length) throw notFound();
  return t;
});
