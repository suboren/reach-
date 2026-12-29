import { appOrigin, authClient } from '../../../lib/auth.ts';

export async function POST(req: Request) {
  const origin = appOrigin();
  if (req.headers.get('origin') !== origin) return Response.json({ error: { code: 'bad_origin', message: '請求來源不正確' } }, { status: 403 });
  await (await authClient()).auth.signOut({ scope: 'local' });
  return Response.redirect(origin + '/', 303);
}
