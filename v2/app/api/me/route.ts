import { session } from '../../../lib/auth.ts';

export async function GET() {
  const me = await session().catch(() => undefined);
  const body = me === undefined ? { state: 'unavailable' } : !me ? { state: 'signed_out' }
    : { state: me.allowed ? 'ready' : 'not_allowed', userId: me.userId, name: me.name };
  return Response.json(body, { headers: { 'Cache-Control': 'no-store' } });
}
