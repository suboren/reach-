import { rpc } from '../../../lib/db.ts';

// 對外只說好或不好，不透露細節。
export async function GET() {
  const started = Date.now();
  const db = await rpc<{ ok: boolean }>('rp_health').then((r) => r.ok === true, () => false);
  return Response.json({ ok: db, database: db ? 'ok' : 'unavailable', ms: Date.now() - started }, { status: db ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
