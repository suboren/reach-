import { appOrigin, authClient } from '../../../lib/auth.ts';

export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get('code'), origin = appOrigin();
  if (!code) return Response.redirect(origin + '/?auth=failed', 303);
  const { error } = await (await authClient()).auth.exchangeCodeForSession(code);
  return Response.redirect(origin + (error ? '/?auth=failed' : '/'), 303);
}
