import { appOrigin, authClient } from '../../../lib/auth.ts';

export async function POST(req: Request) {
  const origin = appOrigin();
  if (req.headers.get('origin') !== origin) return Response.json({ error: { code: 'bad_origin', message: '請求來源不正確' } }, { status: 403 });
  const { data, error } = await (await authClient()).auth.signInWithOAuth({ provider: 'github', options: { redirectTo: origin + '/auth/callback' } });
  if (error || !data.url) return Response.json({ error: { code: 'login_unavailable', message: '現在無法登入，請稍後再試' } }, { status: 502 });
  return Response.json({ url: data.url }, { headers: { 'Cache-Control': 'no-store' } });
}
