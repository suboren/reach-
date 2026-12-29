import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

export function appOrigin(): string {
  const u = new URL(process.env.APP_ORIGIN ?? '');
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) throw new Error('APP_ORIGIN must be https');
  return u.origin;
}
export async function authClient() {
  const jar = await cookies();
  return createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookieOptions: { httpOnly: true, sameSite: 'lax', secure: appOrigin().startsWith('https:'), path: '/' },
    cookies: { getAll: () => jar.getAll(), setAll: (items) => items.forEach(({ name, value, options }) => jar.set(name, value, options)) },
  });
}
export type Session = { userId: string; name: string | null; allowed: boolean };
// 每次都向登入服務確認，不只看 cookie。名單空白時沒有人進得來。
export async function session(): Promise<Session | null> {
  const { data, error } = await (await authClient()).auth.getUser();
  if (error || !data.user) return null;
  const allow = (process.env.REPOPULSE_ALLOWED_USER_IDS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const name = data.user.user_metadata?.user_name;
  return { userId: data.user.id, name: typeof name === 'string' ? name : null, allowed: allow.includes(data.user.id.toLowerCase()) };
}
