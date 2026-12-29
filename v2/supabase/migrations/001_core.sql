-- RepoPulse V2.0 核心資料表。這個資料夾是唯一的 schema 來源。
-- 所有資料表都不開放給任何 API 角色；後端只能透過 002_functions.sql 的 rp_* 函式存取。

create table public.tracked_repos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  github_id bigint not null check (github_id > 0),
  full_name text not null check (full_name ~ '^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$'),
  description text,
  language text,
  license text,
  archived boolean,
  pushed_at timestamptz,
  repo_created_at timestamptz,
  active boolean not null default true,
  removed_at timestamptz,
  favorite boolean not null default false,
  pinned boolean not null default false,
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  sync_generation bigint not null default 0,
  last_attempt_at timestamptz,
  last_success_at timestamptz,
  last_status text not null default 'not_synced'
    check (last_status in ('not_synced', 'running', 'complete', 'partial', 'failed')),
  last_error text,
  -- 每個指標最近一次成功的值與取得時間，只供畫面顯示；快照不會抄這裡的舊值。
  current_metrics jsonb not null default '{}' check (jsonb_typeof(current_metrics) = 'object'),
  created_at timestamptz not null default now(),
  unique (owner_id, github_id),
  unique (owner_id, id),
  check (active = (removed_at is null))
);

create table public.repo_identity_aliases (
  owner_id uuid not null,
  repo_id uuid not null,
  alias text not null,
  origin text not null check (origin in ('sync', 'import')),
  first_seen_at timestamptz not null default now(),
  foreign key (owner_id, repo_id) references public.tracked_repos (owner_id, id) on delete cascade
);
create unique index repo_identity_aliases_once on public.repo_identity_aliases (repo_id, lower(alias));

create table public.import_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
  schema_version int not null check (schema_version in (1, 2)),
  exported_at timestamptz,
  status text not null default 'previewed' check (status in ('previewed', 'partial', 'committed')),
  preview jsonb not null,
  created_at timestamptz not null default now(),
  committed_at timestamptz,
  unique (owner_id, content_hash),
  unique (owner_id, id)
);

create table public.import_items (
  id bigint generated always as identity primary key,
  owner_id uuid not null,
  job_id uuid not null,
  kind text not null check (kind in ('repo', 'workspace', 'notification', 'preferences')),
  item_key text not null,
  payload jsonb not null,
  -- waiting: 還沒向 GitHub 核對；verified: 已核對；pending: 核對不到；applied: 已寫入
  state text not null check (state in ('waiting', 'verified', 'pending', 'applied')),
  verified jsonb,
  reason text,
  unique (job_id, kind, item_key),
  foreign key (owner_id, job_id) references public.import_jobs (owner_id, id) on delete cascade
);

create table public.repo_snapshots (
  id bigint generated always as identity primary key,
  owner_id uuid not null,
  repo_id uuid not null,
  -- server: 伺服器自己向 GitHub 取得；import: 使用者匯入檔的聲明，不算伺服器驗證
  origin text not null check (origin in ('server', 'import')),
  generation bigint,
  import_job_id uuid,
  captured_at timestamptz not null,
  stars bigint check (stars >= 0),
  forks bigint check (forks >= 0),
  open_issues bigint check (open_issues >= 0),
  open_prs bigint check (open_prs >= 0),
  metrics jsonb not null check (jsonb_typeof(metrics) = 'object'),
  check ((origin = 'server') = (generation is not null)),
  check ((origin = 'import') = (import_job_id is not null)),
  unique (repo_id, generation),
  foreign key (owner_id, repo_id) references public.tracked_repos (owner_id, id) on delete cascade,
  foreign key (owner_id, import_job_id) references public.import_jobs (owner_id, id) on delete cascade
);
create index repo_snapshots_time on public.repo_snapshots (repo_id, captured_at desc);
create index repo_snapshots_owner on public.repo_snapshots (owner_id, id);
create unique index repo_snapshots_import_once on public.repo_snapshots (repo_id, captured_at) where origin = 'import';

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  source_key text,
  created_at timestamptz not null default now(),
  unique (owner_id, id),
  unique (owner_id, source_key)
);

create table public.workspace_repos (
  owner_id uuid not null,
  workspace_id uuid not null,
  repo_id uuid not null,
  primary key (workspace_id, repo_id),
  foreign key (owner_id, workspace_id) references public.workspaces (owner_id, id) on delete cascade,
  foreign key (owner_id, repo_id) references public.tracked_repos (owner_id, id) on delete cascade
);
create index workspace_repos_repo on public.workspace_repos (owner_id, repo_id);

create table public.preferences (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  settings jsonb not null default '{}' check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) < 8192),
  updated_at timestamptz not null default now()
);

create table public.sync_attempts (
  id bigint generated always as identity primary key,
  owner_id uuid not null,
  repo_id uuid not null,
  generation bigint not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null check (status in ('running', 'complete', 'partial', 'failed')),
  reason text,
  unique (repo_id, generation),
  foreign key (owner_id, repo_id) references public.tracked_repos (owner_id, id) on delete cascade
);

create table public.release_events (
  owner_id uuid not null,
  repo_id uuid not null,
  release_id bigint not null,
  tag text not null,
  published_at timestamptz,
  first_seen_at timestamptz not null default now(),
  primary key (repo_id, release_id),
  foreign key (owner_id, repo_id) references public.tracked_repos (owner_id, id) on delete cascade
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  repo_id uuid,
  kind text not null check (kind in ('release', 'archived', 'stars', 'imported')),
  dedupe_key text not null,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (owner_id, dedupe_key),
  foreign key (owner_id, repo_id) references public.tracked_repos (owner_id, id) on delete cascade
);
create index notifications_recent on public.notifications (owner_id, created_at desc);

-- GitHub 額度：依「用哪一種身分呼叫」和 core/search 分開計算，用行鎖避免同時超用。
create table public.api_budget (
  credential text not null,
  resource text not null check (resource in ('core', 'search')),
  window_seconds int not null check (window_seconds > 0),
  max_calls int not null check (max_calls > 0),
  window_start timestamptz not null default now(),
  used int not null default 0 check (used >= 0),
  blocked_until timestamptz,
  gh_remaining int,
  gh_limit int,
  gh_reset timestamptz,
  gh_seen_at timestamptz,
  primary key (credential, resource)
);
insert into public.api_budget (credential, resource, window_seconds, max_calls) values
  ('anonymous', 'core', 3600, 40),
  ('anonymous', 'search', 3600, 8),
  ('oauth_app', 'core', 3600, 2000),
  ('oauth_app', 'search', 60, 8);

-- 公開資料的 ETag 快取，讓沒有變動的內容不用重抓。
create table public.api_cache (
  cache_key text primary key,
  etag text not null,
  body jsonb not null,
  fetched_at timestamptz not null default now()
);

create table public.owner_rate (
  owner_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  window_start timestamptz not null default now(),
  used int not null default 0,
  primary key (owner_id, action)
);

create table public.audit_events (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  detail jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_events_recent on public.audit_events (owner_id, created_at desc);

-- 關閉所有 API 角色對資料表的權限，連後端金鑰也不能直接讀寫資料表。
do $$
declare t text;
begin
  foreach t in array array['tracked_repos', 'repo_identity_aliases', 'import_jobs', 'import_items', 'repo_snapshots',
    'workspaces', 'workspace_repos', 'preferences', 'sync_attempts', 'release_events', 'notifications',
    'api_budget', 'api_cache', 'owner_rate', 'audit_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
  end loop;
end $$;
revoke all on all sequences in schema public from public, anon, authenticated, service_role;
