// 啟動整套本機測試環境：假 GitHub、三個測試帳號、正式編譯的網站。先執行 supabase start 和 next build。
import { spawn, execFileSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

export const USERS = { alice: 'aaaaaaaa-0000-4000-8000-000000000001', bob: 'bbbbbbbb-0000-4000-8000-000000000002', mallory: 'cccccccc-0000-4000-8000-000000000003' };
const s = JSON.parse(execFileSync('npx', ['supabase', 'status', '-o', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
const admin = createClient(s.API_URL, s.SERVICE_ROLE_KEY, { auth: { persistSession: false } });
for (const [name, id] of Object.entries(USERS)) {
  const { error } = await admin.auth.admin.createUser({ id, email: `${name}@example.test`, email_confirm: true });
  if (error && !/already/.test(error.message)) throw error;
}
const port = process.env.PORT ?? '3000';
const env = { ...process.env, SUPABASE_URL: s.API_URL, SUPABASE_PUBLISHABLE_KEY: s.PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY: s.SECRET_KEY,
  APP_ORIGIN: `http://localhost:${port}`, REPOPULSE_ALLOWED_USER_IDS: `${USERS.alice},${USERS.bob}`, NEXT_TELEMETRY_DISABLED: '1',
  // REAL_GITHUB=1：登入仍用測試帳號，專案資料改向真的 GitHub 查。
  ...(process.env.REAL_GITHUB ? {} : { GITHUB_API_BASE_FOR_TESTS: 'http://127.0.0.1:4010' }) };
const kids = [spawn('node', ['tests/fake-github.ts'], { stdio: 'inherit', env }), spawn('node', ['node_modules/next/dist/bin/next', 'start', '-p', port], { stdio: 'inherit', env })];
const stop = () => { kids.forEach((k) => k.kill()); process.exit(0); };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
kids.forEach((k) => k.on('exit', (code) => { if (code) { console.error('子程序結束', code); stop(); } }));
