-- 後端唯一的資料入口。每個函式都收 p_owner，值來自伺服器驗證過的登入身分，絕不來自請求內容。
-- 只有 service_role 能執行（檔案最後統一設定）。

-- ───────── 額度、快取、使用次數 ─────────
create function public.rp_claim_budget(p_credential text, p_resource text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare b public.api_budget%rowtype; v_now timestamptz := clock_timestamp(); v_end timestamptz;
begin
  select * into b from public.api_budget where credential = p_credential and resource = p_resource for update;
  if not found then raise exception 'unknown budget'; end if;
  if b.blocked_until > v_now then
    return jsonb_build_object('ok', false, 'retryAt', b.blocked_until, 'reason', 'github_limit');
  end if;
  v_end := b.window_start + make_interval(secs => b.window_seconds);
  if v_end <= v_now then b.used := 0; b.window_start := v_now; v_end := v_now + make_interval(secs => b.window_seconds); end if;
  if b.used >= b.max_calls then
    return jsonb_build_object('ok', false, 'retryAt', v_end, 'reason', 'local_budget');
  end if;
  update public.api_budget set used = b.used + 1, window_start = b.window_start
    where credential = p_credential and resource = p_resource;
  return jsonb_build_object('ok', true);
end $$;

-- p_resource 為 null 代表次要限流：同一身分的所有呼叫都要停。
create function public.rp_block_budget(p_credential text, p_resource text, p_until timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.api_budget set blocked_until = greatest(coalesce(blocked_until, p_until), p_until)
  where credential = p_credential and (p_resource is null or resource = p_resource);
$$;

create function public.rp_note_quota(p_credential text, p_resource text, p_remaining int, p_limit int, p_reset timestamptz) returns void
language sql security definer set search_path = '' as $$
  update public.api_budget set gh_remaining = p_remaining, gh_limit = p_limit, gh_reset = p_reset, gh_seen_at = clock_timestamp()
  where credential = p_credential and resource = p_resource;
$$;

create function public.rp_quota(p_credential text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(resource, jsonb_build_object(
    'used', case when window_start + make_interval(secs => window_seconds) <= now() then 0 else used end,
    'maxCalls', max_calls, 'windowSeconds', window_seconds,
    'blockedUntil', case when blocked_until > now() then blocked_until end,
    'githubRemaining', case when gh_reset > now() then gh_remaining end,
    'githubLimit', gh_limit, 'githubReset', gh_reset, 'githubSeenAt', gh_seen_at)), '{}')
  from public.api_budget where credential = p_credential;
$$;

create function public.rp_cache_get(p_key text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('etag', etag, 'body', body) from public.api_cache where cache_key = p_key;
$$;

create function public.rp_cache_put(p_key text, p_etag text, p_body jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.api_cache (cache_key, etag, body) values (p_key, p_etag, p_body)
  on conflict (cache_key) do update set etag = excluded.etag, body = excluded.body, fetched_at = now();
  delete from public.api_cache where fetched_at < now() - interval '30 days';
end $$;

create function public.rp_owner_rate(p_owner uuid, p_action text, p_max int, p_seconds int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_used int;
begin
  insert into public.owner_rate as r (owner_id, action, window_start, used) values (p_owner, p_action, clock_timestamp(), 1)
  on conflict (owner_id, action) do update set
    used = case when r.window_start + make_interval(secs => p_seconds) <= clock_timestamp() then 1 else r.used + 1 end,
    window_start = case when r.window_start + make_interval(secs => p_seconds) <= clock_timestamp() then clock_timestamp() else r.window_start end
  returning used into v_used;
  return v_used <= p_max;
end $$;

-- ───────── 成長基準與專案輸出 ─────────
-- 找目標時間之前、容差之內的真實採樣（24h 容許早 12 小時，7/30 天容許早 24 小時）；找不到就是資料不足。
create function public.rp_growth(p_repo uuid, p_metrics jsonb, p_days int) returns jsonb
language sql stable security definer set search_path = '' as $$
  with latest as (
    select (p_metrics->'stars'->>'value')::bigint as stars, (p_metrics->'stars'->>'fetchedAt')::timestamptz as at
    where p_metrics->'stars'->>'source' = 'live' and (p_metrics->'stars'->>'fetchedAt')::timestamptz > now() - interval '24 hours'
  )
  select jsonb_build_object('delta', l.stars - b.stars,
      'pct', case when b.stars > 0 then round((l.stars - b.stars) * 100.0 / b.stars, 2) end,
      'from', b.captured_at, 'to', l.at, 'baseOrigin', b.origin)
  from latest l cross join lateral (
    select s.stars, s.captured_at, s.origin from public.repo_snapshots s
    where s.repo_id = p_repo and s.stars is not null
      and s.captured_at <= l.at - make_interval(days => p_days)
      and s.captured_at >= l.at - make_interval(days => p_days) - case when p_days = 1 then interval '12 hours' else interval '24 hours' end
    order by s.captured_at desc, s.origin desc limit 1) b;
$$;

create function public.rp_repo_json(r public.tracked_repos, p_full boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', r.id, 'githubId', r.github_id, 'fullName', r.full_name, 'description', r.description,
    'language', r.language, 'license', r.license, 'archived', r.archived,
    'pushedAt', r.pushed_at, 'createdAt', r.repo_created_at,
    'favorite', r.favorite, 'pinned', r.pinned, 'tags', to_jsonb(r.tags),
    'workspaceIds', coalesce((select jsonb_agg(w.workspace_id order by w.workspace_id) from public.workspace_repos w where w.repo_id = r.id), '[]'),
    'lastAttemptAt', r.last_attempt_at, 'lastSuccessAt', r.last_success_at,
    'lastStatus', case when r.last_status = 'running' and r.last_attempt_at < now() - interval '5 minutes' then 'failed' else r.last_status end,
    'lastError', r.last_error,
    'metrics', case when p_full then r.current_metrics
      else (r.current_metrics #- '{latestRelease,value,body}') #- '{recentActivity,value}' end,
    'growth', jsonb_build_object('d1', public.rp_growth(r.id, r.current_metrics, 1),
      'd7', public.rp_growth(r.id, r.current_metrics, 7), 'd30', public.rp_growth(r.id, r.current_metrics, 30)),
    'snapshotCount', (select count(*) from public.repo_snapshots s where s.repo_id = r.id));
$$;

create function public.rp_list_repos(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.rp_repo_json(r, false) order by lower(r.full_name)), '[]')
  from public.tracked_repos r where r.owner_id = p_owner and r.active;
$$;

create function public.rp_get_repo(p_owner uuid, p_repo uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select public.rp_repo_json(r, true) || jsonb_build_object(
    'aliases', coalesce((select jsonb_agg(a.alias order by a.first_seen_at) from public.repo_identity_aliases a
      where a.repo_id = r.id and lower(a.alias) <> lower(r.full_name)), '[]'),
    'attempts', coalesce((select jsonb_agg(jsonb_build_object('startedAt', t.started_at, 'finishedAt', t.finished_at, 'status', t.status, 'reason', t.reason))
      from (select * from public.sync_attempts s where s.repo_id = r.id order by s.generation desc limit 10) t), '[]'))
  from public.tracked_repos r where r.owner_id = p_owner and r.id = p_repo and r.active;
$$;

create function public.rp_activity(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(e.item), '[]') from (
    select x.item || jsonb_build_object('repo', r.full_name) as item
    from public.tracked_repos r
    cross join lateral jsonb_array_elements(case when jsonb_typeof(r.current_metrics->'recentActivity'->'value') = 'array'
      then r.current_metrics->'recentActivity'->'value' else '[]'::jsonb end) x(item)
    where r.owner_id = p_owner and r.active
    order by x.item->>'createdAt' desc limit 50) e;
$$;

-- p_repo 為 null 時回傳全部追蹤中的專案。每個專案最多 2000 點，多的只留最近的並標示。
create function public.rp_trends(p_owner uuid, p_repo uuid, p_metric text, p_from timestamptz, p_to timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_metric not in ('stars', 'forks', 'openIssues', 'openPRs') then raise exception 'bad metric'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('repoId', r.id, 'fullName', r.full_name,
      'truncated', p.n > 2000, 'points', p.points) order by lower(r.full_name)), '[]')
    from public.tracked_repos r cross join lateral (
      select count(*) as n, coalesce(jsonb_agg(jsonb_build_object('t', q.captured_at, 'v', q.v, 'origin', q.origin) order by q.captured_at)
        filter (where q.rn <= 2000), '[]') as points
      from (select y.*, row_number() over (order by y.captured_at desc) as rn from (
          select s.captured_at, s.origin,
            case p_metric when 'stars' then s.stars when 'forks' then s.forks when 'openIssues' then s.open_issues else s.open_prs end as v
          from public.repo_snapshots s
          where s.owner_id = p_owner and s.repo_id = r.id and s.captured_at >= p_from and s.captured_at <= p_to) y
        where y.v is not null) q) p
    where r.owner_id = p_owner and r.active and (p_repo is null or r.id = p_repo));
end $$;

-- ───────── 追蹤、同步 ─────────
create function public.rp_add_repo(p_owner uuid, p_raw jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old public.tracked_repos%rowtype; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('rp_add_repo:' || p_owner::text, 0));
  select * into v_old from public.tracked_repos where owner_id = p_owner and github_id = (p_raw->>'githubId')::bigint for update;
  if found and v_old.active then return jsonb_build_object('state', 'exists', 'id', v_old.id, 'fullName', v_old.full_name); end if;
  if (select count(*) from public.tracked_repos where owner_id = p_owner and active) >= 200 then
    return jsonb_build_object('state', 'limit');
  end if;
  insert into public.tracked_repos as t (owner_id, github_id, full_name, description, language, license, archived, pushed_at, repo_created_at)
  values (p_owner, (p_raw->>'githubId')::bigint, p_raw->>'fullName', p_raw->>'description', p_raw->>'language', p_raw->>'license',
    (p_raw->>'archived')::boolean, (p_raw->>'pushedAt')::timestamptz, (p_raw->>'createdAt')::timestamptz)
  on conflict (owner_id, github_id) do update set active = true, removed_at = null, full_name = excluded.full_name,
    description = excluded.description, language = excluded.language, license = excluded.license, archived = excluded.archived,
    pushed_at = excluded.pushed_at, repo_created_at = excluded.repo_created_at
  returning id into v_id;
  insert into public.repo_identity_aliases (owner_id, repo_id, alias, origin) values (p_owner, v_id, p_raw->>'fullName', 'sync') on conflict do nothing;
  return jsonb_build_object('state', case when v_old.id is null then 'added' else 'restored' end, 'id', v_id, 'fullName', p_raw->>'fullName');
end $$;

create function public.rp_begin_sync(p_owner uuid, p_repo uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.tracked_repos%rowtype;
begin
  select * into r from public.tracked_repos where id = p_repo and owner_id = p_owner and active for update;
  if not found then return jsonb_build_object('state', 'not_found'); end if;
  if r.last_attempt_at > clock_timestamp() - interval '60 seconds' then
    return jsonb_build_object('state', 'cooldown', 'retryAt', r.last_attempt_at + interval '60 seconds');
  end if;
  update public.sync_attempts set status = 'failed', reason = 'superseded', finished_at = clock_timestamp() where repo_id = p_repo and status = 'running';
  update public.tracked_repos set sync_generation = sync_generation + 1, last_attempt_at = clock_timestamp(), last_status = 'running'
    where id = p_repo returning * into r;
  insert into public.sync_attempts (owner_id, repo_id, generation, status) values (p_owner, p_repo, r.sync_generation, 'running');
  return jsonb_build_object('state', 'ok', 'generation', r.sync_generation, 'fullName', r.full_name, 'githubId', r.github_id);
end $$;

-- 顯示用的最近值：這次成功就換新，沒成功就留舊值並改標快取（匯入的仍標匯入）。
create function public.rp_merge_metrics(p_old jsonb, p_new jsonb, p_error text) returns jsonb
language sql immutable security definer set search_path = '' as $$
  select jsonb_object_agg(k, case
    when p_new->k->>'source' = 'live' then p_new->k
    when p_old->k->>'source' in ('live', 'cache', 'import') and (p_old->k->>'status' = 'not_applicable' or p_old->k->'value' <> 'null'::jsonb)
      then (p_old->k) || jsonb_build_object('source', case when p_old->k->>'source' = 'import' then 'import' else 'cache' end,
        'status', case when p_old->k->>'status' = 'not_applicable' then 'not_applicable' else 'stale' end,
        'error', coalesce(p_new->k->>'error', p_error))
    else jsonb_build_object('value', null, 'source', 'unknown', 'status', 'error', 'fetchedAt', null, 'error', coalesce(p_new->k->>'error', p_error)) end)
  from unnest(array['stars', 'forks', 'openIssues', 'openPRs', 'latestRelease', 'recentActivity']) k;
$$;

-- 世代不符、已移除或已被取代的舊工作一律丟棄，不寫快照也不發通知。
create function public.rp_finish_sync(p_owner uuid, p_repo uuid, p_generation bigint, p_status text, p_raw jsonb, p_captured timestamptz, p_metrics jsonb, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  o public.tracked_repos%rowtype; v_metrics jsonb; v_old_rel jsonb; v_new_rel jsonb; v_fresh boolean; v_rows int;
  v_growth jsonb; v_threshold bigint; v_name text; v_slim jsonb;
begin
  if p_status not in ('complete', 'partial', 'failed') then raise exception 'bad status'; end if;
  select * into o from public.tracked_repos where id = p_repo and owner_id = p_owner and active
    and sync_generation = p_generation and last_status = 'running' for update;
  if not found then return false; end if;
  update public.sync_attempts set status = p_status, reason = p_reason, finished_at = clock_timestamp()
    where repo_id = p_repo and generation = p_generation;

  if p_status = 'failed' then
    update public.tracked_repos set last_status = 'failed', last_error = p_reason,
      current_metrics = public.rp_merge_metrics(current_metrics, '{}', p_reason) where id = p_repo;
    return true;
  end if;
  if (p_raw->>'githubId')::bigint is distinct from o.github_id then raise exception 'identity mismatch'; end if;

  v_name := p_raw->>'fullName';
  v_metrics := public.rp_merge_metrics(o.current_metrics, p_metrics, p_reason);
  -- 快照只留數字與來源；Release 內文和事件只放在最近值，不重複存進歷史。
  v_slim := (p_metrics #- '{recentActivity,value}') #- '{latestRelease,value,body}';
  insert into public.repo_snapshots (owner_id, repo_id, origin, generation, captured_at, stars, forks, open_issues, open_prs, metrics)
  values (p_owner, p_repo, 'server', p_generation, p_captured, (p_metrics->'stars'->>'value')::bigint, (p_metrics->'forks'->>'value')::bigint,
    (p_metrics->'openIssues'->>'value')::bigint, (p_metrics->'openPRs'->>'value')::bigint, v_slim);
  update public.tracked_repos set last_status = p_status, last_error = p_reason, last_success_at = p_captured, current_metrics = v_metrics,
    full_name = v_name, description = p_raw->>'description', language = p_raw->>'language', license = p_raw->>'license',
    archived = (p_raw->>'archived')::boolean, pushed_at = (p_raw->>'pushedAt')::timestamptz, repo_created_at = (p_raw->>'createdAt')::timestamptz
    where id = p_repo;
  insert into public.repo_identity_aliases (owner_id, repo_id, alias, origin) values (p_owner, p_repo, v_name, 'sync') on conflict do nothing;

  -- 新 Release：之前真的讀到過（含確認沒有）才通知；同一個 release ID 只算一次；不把較舊的版本當成新的。
  v_old_rel := o.current_metrics->'latestRelease'; v_new_rel := p_metrics->'latestRelease';
  if v_new_rel->>'source' = 'live' and v_new_rel->'value'->>'id' is not null then
    insert into public.release_events (owner_id, repo_id, release_id, tag, published_at)
    values (p_owner, p_repo, (v_new_rel->'value'->>'id')::bigint, v_new_rel->'value'->>'tagName', (v_new_rel->'value'->>'publishedAt')::timestamptz)
    on conflict do nothing;
    get diagnostics v_rows = row_count;
    v_fresh := v_rows = 1 and v_old_rel->>'source' in ('live', 'cache', 'import')
      and (v_old_rel->>'status' = 'not_applicable' or v_old_rel->'value'->>'tagName' is not null)
      and v_old_rel->'value'->>'tagName' is distinct from v_new_rel->'value'->>'tagName'
      and coalesce((v_new_rel->'value'->>'publishedAt')::timestamptz > (v_old_rel->'value'->>'publishedAt')::timestamptz, true);
    if v_fresh then
      insert into public.notifications (owner_id, repo_id, kind, dedupe_key, title, body)
      values (p_owner, p_repo, 'release', 'release|' || o.github_id || '|' || (v_new_rel->'value'->>'id'),
        '新 Release：' || v_name, '版本 ' || (v_new_rel->'value'->>'tagName')) on conflict do nothing;
    end if;
  end if;
  if o.archived is false and (p_raw->>'archived')::boolean then
    insert into public.notifications (owner_id, repo_id, kind, dedupe_key, title, body)
    values (p_owner, p_repo, 'archived', 'archived|' || o.github_id || '|' || p_generation,
      '專案已封存：' || v_name, 'GitHub 顯示這個專案已封存') on conflict do nothing;
  end if;
  v_growth := public.rp_growth(p_repo, v_metrics, 1);
  select (settings->>'notifyThreshold')::bigint into v_threshold from public.preferences where owner_id = p_owner;
  if (v_growth->>'delta')::bigint >= coalesce(v_threshold, 100) then
    insert into public.notifications (owner_id, repo_id, kind, dedupe_key, title, body)
    values (p_owner, p_repo, 'stars', 'stars|' || o.github_id || '|' || to_char(p_captured at time zone 'UTC', 'YYYY-MM-DD'),
      'Stars 異常成長：' || v_name, '近 24 小時（基準容許 12 小時偏差）淨增 ' || (v_growth->>'delta') || ' Stars') on conflict do nothing;
  end if;
  return true;
end $$;

create function public.rp_remove_repo(p_owner uuid, p_repo uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.tracked_repos set active = false, removed_at = clock_timestamp(), sync_generation = sync_generation + 1, last_status = 'not_synced'
    where id = p_repo and owner_id = p_owner and active;
  if not found then return false; end if;
  update public.sync_attempts set status = 'failed', reason = 'tracking removed', finished_at = clock_timestamp() where repo_id = p_repo and status = 'running';
  insert into public.audit_events (owner_id, action, detail) values (p_owner, 'repo.remove', jsonb_build_object('repoId', p_repo));
  return true;
end $$;

create function public.rp_patch_repo(p_owner uuid, p_repo uuid, p_favorite boolean, p_pinned boolean, p_tags text[], p_workspaces uuid[]) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.tracked_repos set favorite = coalesce(p_favorite, favorite), pinned = coalesce(p_pinned, pinned), tags = coalesce(p_tags, tags)
    where id = p_repo and owner_id = p_owner and active;
  if not found then return false; end if;
  if p_workspaces is not null then
    if exists (select 1 from unnest(p_workspaces) w where not exists (select 1 from public.workspaces x where x.id = w and x.owner_id = p_owner)) then
      raise exception 'unknown workspace' using errcode = 'P0002';
    end if;
    delete from public.workspace_repos where owner_id = p_owner and repo_id = p_repo and workspace_id <> all (p_workspaces);
    insert into public.workspace_repos (owner_id, workspace_id, repo_id) select p_owner, w, p_repo from unnest(p_workspaces) w on conflict do nothing;
  end if;
  return true;
end $$;

-- ───────── 工作區、通知、偏好 ─────────
create function public.rp_list_workspaces(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'createdAt', w.created_at,
    'repoCount', (select count(*) from public.workspace_repos x join public.tracked_repos r on r.id = x.repo_id and r.active where x.workspace_id = w.id)) order by w.created_at, w.id), '[]')
  from public.workspaces w where w.owner_id = p_owner;
$$;

create function public.rp_create_workspace(p_owner uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('rp_workspace:' || p_owner::text, 0));
  if (select count(*) from public.workspaces where owner_id = p_owner) >= 50 then return jsonb_build_object('state', 'limit'); end if;
  insert into public.workspaces (owner_id, name) values (p_owner, btrim(p_name)) returning id into v_id;
  return jsonb_build_object('state', 'ok', 'id', v_id);
end $$;

create function public.rp_rename_workspace(p_owner uuid, p_id uuid, p_name text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.workspaces set name = btrim(p_name) where id = p_id and owner_id = p_owner;
  return found;
end $$;

create function public.rp_delete_workspace(p_owner uuid, p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.workspaces where id = p_id and owner_id = p_owner;
  if not found then return false; end if;
  insert into public.audit_events (owner_id, action, detail) values (p_owner, 'workspace.delete', jsonb_build_object('workspaceId', p_id));
  return true;
end $$;

create function public.rp_list_notifications(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('unread', (select count(*) from public.notifications where owner_id = p_owner and read_at is null),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'repoId', n.repo_id, 'kind', n.kind, 'title', n.title, 'body', n.body,
      'createdAt', n.created_at, 'readAt', n.read_at)) from (select * from public.notifications where owner_id = p_owner order by created_at desc, id limit 200) n), '[]'));
$$;

-- p_ids 為 null 代表全部已讀。
create function public.rp_read_notifications(p_owner uuid, p_ids uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update public.notifications set read_at = clock_timestamp() where owner_id = p_owner and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create function public.rp_get_preferences(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce((select settings from public.preferences where owner_id = p_owner), '{}');
$$;

create function public.rp_patch_preferences(p_owner uuid, p_patch jsonb) returns jsonb
language sql security definer set search_path = '' as $$
  insert into public.preferences as p (owner_id, settings) values (p_owner, p_patch)
  on conflict (owner_id) do update set settings = p.settings || excluded.settings, updated_at = now()
  returning settings;
$$;

-- ───────── V1.1 匯入 ─────────
create function public.rp_import_status(p_owner uuid, p_job uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('jobId', j.id, 'status', j.status, 'createdAt', j.created_at, 'committedAt', j.committed_at, 'preview', j.preview,
    'repos', (select jsonb_build_object('waiting', count(*) filter (where state = 'waiting'), 'verified', count(*) filter (where state = 'verified'),
        'pending', count(*) filter (where state = 'pending'), 'applied', count(*) filter (where state = 'applied'))
      from public.import_items where job_id = j.id and kind = 'repo'),
    'pendingRepos', coalesce((select jsonb_agg(jsonb_build_object('fullName', payload->>'fullName', 'reason', reason) order by id)
      from public.import_items where job_id = j.id and kind = 'repo' and state in ('pending', 'waiting')), '[]'))
  from public.import_jobs j where j.id = p_job and j.owner_id = p_owner;
$$;

-- 預覽只存下驗證過的內容，不動使用者現有資料。同一份檔案（同樣雜湊）只會有一筆工作。
create function public.rp_import_preview(p_owner uuid, p_hash text, p_version int, p_exported timestamptz, p_preview jsonb, p_items jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.import_jobs (owner_id, content_hash, schema_version, exported_at, preview)
  values (p_owner, p_hash, p_version, p_exported, p_preview) on conflict (owner_id, content_hash) do nothing returning id into v_id;
  if v_id is not null then
    insert into public.import_items (owner_id, job_id, kind, item_key, payload, state)
    select p_owner, v_id, i->>'kind', i->>'key', i->'payload', case when i->>'kind' = 'repo' then 'waiting' else 'verified' end
    from jsonb_array_elements(p_items) i;
  else
    select id into v_id from public.import_jobs where owner_id = p_owner and content_hash = p_hash;
  end if;
  return public.rp_import_status(p_owner, v_id);
end $$;

create function public.rp_import_to_verify(p_owner uuid, p_job uuid, p_retry boolean, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('itemId', i.id, 'fullName', i.payload->>'fullName', 'claimedId', i.payload->'githubId')), '[]')
  from (select * from public.import_items where owner_id = p_owner and job_id = p_job and kind = 'repo'
    and (state = 'waiting' or (p_retry and state = 'pending')) order by id limit p_limit) i;
$$;

create function public.rp_import_verified(p_owner uuid, p_item bigint, p_verified jsonb, p_reason text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.import_items set state = case when p_verified is null then 'pending' else 'verified' end, verified = p_verified, reason = p_reason
    where id = p_item and owner_id = p_owner and kind = 'repo' and state in ('waiting', 'pending');
  return found;
end $$;

-- 一次交易寫入所有已核對的項目；任何一筆出錯就全部不寫。只合併：現有資料與較新的伺服器數值不會被蓋掉。
create function public.rp_import_commit(p_owner uuid, p_job uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j public.import_jobs%rowtype; i public.import_items%rowtype; r public.tracked_repos%rowtype; v jsonb; s jsonb; w text;
  v_ws uuid; v_rows int; v_left int; v_metrics jsonb; k text;
  n_repos int := 0; n_merged int := 0; n_snaps int := 0; n_dup int := 0; n_ws int := 0; n_notes int := 0; n_prefs int := 0;
begin
  select * into j from public.import_jobs where id = p_job and owner_id = p_owner for update;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('rp_add_repo:' || p_owner::text, 0));

  for i in select * from public.import_items where job_id = p_job and kind = 'workspace' and state = 'verified' order by id loop
    if not exists (select 1 from public.workspaces where owner_id = p_owner and (source_key = i.item_key or id::text = i.item_key)) then
      select id into v_ws from public.workspaces where owner_id = p_owner and source_key is null and name = i.payload->>'name' order by created_at limit 1;
      if v_ws is not null then update public.workspaces set source_key = i.item_key where id = v_ws;
      else insert into public.workspaces (owner_id, name, source_key) values (p_owner, i.payload->>'name', i.item_key); n_ws := n_ws + 1; end if;
    end if;
    update public.import_items set state = 'applied' where id = i.id;
  end loop;

  for i in select * from public.import_items where job_id = p_job and kind = 'repo' and state = 'verified' order by id loop
    v := i.verified;
    select * into r from public.tracked_repos where owner_id = p_owner and github_id = (v->>'githubId')::bigint for update;
    if found then
      n_merged := n_merged + 1;
      update public.tracked_repos t set active = true, removed_at = null,
        favorite = t.favorite or (i.payload->>'favorite')::boolean, pinned = t.pinned or (i.payload->>'pinned')::boolean,
        tags = (select coalesce(array_agg(x.tag order by x.ord), '{}') from (
          select tag, min(ord) as ord from unnest(t.tags || array(select jsonb_array_elements_text(i.payload->'tags'))) with ordinality u(tag, ord)
          group by tag order by min(ord) limit 20) x)
        where t.id = r.id returning * into r;
    else
      n_repos := n_repos + 1;
      insert into public.tracked_repos (owner_id, github_id, full_name, description, language, license, archived, pushed_at, repo_created_at, favorite, pinned, tags)
      values (p_owner, (v->>'githubId')::bigint, v->>'fullName', v->>'description', v->>'language', v->>'license', (v->>'archived')::boolean,
        (v->>'pushedAt')::timestamptz, (v->>'createdAt')::timestamptz, (i.payload->>'favorite')::boolean, (i.payload->>'pinned')::boolean,
        array(select jsonb_array_elements_text(i.payload->'tags') limit 20)) returning * into r;
    end if;
    insert into public.repo_identity_aliases (owner_id, repo_id, alias, origin)
      select p_owner, r.id, a, 'import' from unnest(array[v->>'fullName', i.payload->>'fullName']) a on conflict do nothing;

    -- 最近值只補空的，並標成匯入。
    v_metrics := r.current_metrics;
    foreach k in array array['stars', 'forks', 'openIssues', 'openPRs', 'latestRelease', 'recentActivity'] loop
      if i.payload->'metrics' ? k and coalesce(v_metrics->k->>'source', 'unknown') = 'unknown' then
        v_metrics := jsonb_set(v_metrics, array[k], i.payload->'metrics'->k);
      end if;
    end loop;
    update public.tracked_repos set current_metrics = v_metrics where id = r.id;

    for s in select * from jsonb_array_elements(i.payload->'snapshots') loop
      insert into public.repo_snapshots (owner_id, repo_id, origin, import_job_id, captured_at, stars, forks, open_issues, open_prs, metrics)
      select p_owner, r.id, 'import', p_job, (s->>'capturedAt')::timestamptz, (s->>'stars')::bigint, (s->>'forks')::bigint,
        (s->>'openIssues')::bigint, (s->>'openPRs')::bigint, jsonb_build_object('claimedSources', coalesce(s->'fieldSources', '{}'))
      where not exists (select 1 from public.repo_snapshots x where x.repo_id = r.id and x.captured_at = (s->>'capturedAt')::timestamptz)
      on conflict do nothing;
      get diagnostics v_rows = row_count;
      n_snaps := n_snaps + v_rows; n_dup := n_dup + 1 - v_rows;
    end loop;

    for w in select jsonb_array_elements_text(i.payload->'workspaceKeys') loop
      insert into public.workspace_repos (owner_id, workspace_id, repo_id)
        select p_owner, x.id, r.id from public.workspaces x where x.owner_id = p_owner and (x.source_key = w or x.id::text = w) on conflict do nothing;
    end loop;
    update public.import_items set state = 'applied', reason = null where id = i.id;
  end loop;
  if (select count(*) from public.tracked_repos where owner_id = p_owner and active) > 200 then
    raise exception 'repo limit' using errcode = 'P0001', hint = 'limit';
  end if;

  for i in select * from public.import_items where job_id = p_job and kind = 'notification' and state = 'verified' order by id loop
    insert into public.notifications (owner_id, kind, dedupe_key, title, body, created_at, read_at)
    select p_owner, 'imported', 'v1|' || i.item_key, i.payload->>'title', i.payload->>'body', (i.payload->>'createdAt')::timestamptz,
      case when (i.payload->>'read')::boolean then (i.payload->>'createdAt')::timestamptz end
    where not exists (select 1 from public.notifications x where x.owner_id = p_owner and x.dedupe_key = i.item_key) on conflict do nothing;
    get diagnostics v_rows = row_count;
    n_notes := n_notes + v_rows;
    update public.import_items set state = 'applied' where id = i.id;
  end loop;

  for i in select * from public.import_items where job_id = p_job and kind = 'preferences' and state = 'verified' loop
    insert into public.preferences as p (owner_id, settings) values (p_owner, i.payload)
      on conflict (owner_id) do update set settings = excluded.settings || p.settings, updated_at = now();
    n_prefs := 1;
    update public.import_items set state = 'applied' where id = i.id;
  end loop;

  select count(*) into v_left from public.import_items where job_id = p_job and state <> 'applied';
  update public.import_jobs set status = case when v_left = 0 then 'committed' else 'partial' end, committed_at = now() where id = p_job;
  v := jsonb_build_object('reposAdded', n_repos, 'reposMerged', n_merged, 'snapshotsAdded', n_snaps, 'snapshotsAlreadyThere', n_dup,
    'workspacesAdded', n_ws, 'notificationsAdded', n_notes, 'preferencesApplied', n_prefs);
  insert into public.audit_events (owner_id, action, detail) values (p_owner, 'import.commit', v || jsonb_build_object('jobId', p_job, 'left', v_left));
  return public.rp_import_status(p_owner, p_job) || jsonb_build_object('result', v);
end $$;

-- ───────── 匯出 ─────────
create function public.rp_export(p_owner uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'repos', coalesce((select jsonb_agg(public.rp_repo_json(r, true) order by lower(r.full_name)) from public.tracked_repos r where r.owner_id = p_owner and r.active), '[]'),
    'workspaces', public.rp_list_workspaces(p_owner), 'preferences', public.rp_get_preferences(p_owner),
    'notifications', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'body', n.body, 'dedupeKey', n.dedupe_key,
      'read', n.read_at is not null, 'createdAt', n.created_at) order by n.created_at desc)
      from (select * from public.notifications where owner_id = p_owner order by created_at desc limit 200) n), '[]'));
$$;

-- 歷史可能很大，分頁取出，由後端邊讀邊送。
create function public.rp_export_snapshots(p_owner uuid, p_after bigint, p_limit int) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'repoId', s.repo_id, 'githubId', r.github_id, 'fullName', r.full_name, 'active', r.active, 'origin', s.origin,
    'capturedAt', s.captured_at, 'stars', s.stars, 'forks', s.forks, 'openIssues', s.open_issues, 'openPRs', s.open_prs) order by s.id), '[]')
  from (select * from public.repo_snapshots where owner_id = p_owner and id > p_after order by id limit least(p_limit, 5000)) s
  join public.tracked_repos r on r.id = s.repo_id;
$$;

create function public.rp_audit(p_owner uuid, p_action text, p_detail jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_events (owner_id, action, detail) values (p_owner, p_action, p_detail);
$$;

create function public.rp_health() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ok', true, 'time', now(), 'schema', 2);
$$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'rp\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;
-- 內部輔助函式不直接開放。
revoke execute on function public.rp_growth(uuid, jsonb, int), public.rp_repo_json(public.tracked_repos, boolean), public.rp_merge_metrics(jsonb, jsonb, text) from service_role;
