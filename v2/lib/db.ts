import 'server-only';
import { createClient } from '@supabase/supabase-js';

export type Rpc = <T>(fn: string, args?: Record<string, unknown>) => Promise<T>;
export class DbError extends Error {
  code: string; hint: string;
  constructor(code: string, hint = '') { super(`database error ${code}`); this.code = code; this.hint = hint; }
}
let client: ReturnType<typeof createClient> | undefined;
function admin() {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new DbError('not_configured');
  return (client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }));
}
// 後端唯一碰資料庫的方式：呼叫 rp_* 函式。資料表本身對後端金鑰也是關閉的。
export const rpc: Rpc = async (fn, args = {}) => {
  const { data, error } = await admin().rpc(fn as never, args as never);
  if (error) throw new DbError(error.code || 'unknown', error.hint || '');
  return data as never;
};
