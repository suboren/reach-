#!/usr/bin/env bash
# 備份還原演練：把本機測試資料庫備份，還原到另一個全新的資料庫，逐表比對筆數和內容。
set -euo pipefail
db=supabase_db_repopulse-v2 target=restore_drill
run() { docker exec -i "$db" psql -U supabase_admin -v ON_ERROR_STOP=1 -XqAt "$@"; }
sums='select c.relname, (xpath($$/row/n/text()$$, query_to_xml(format($$select count(*) || chr(32) || coalesce(md5(string_agg(t::text, chr(10) order by t::text)), chr(45)) n from public.%I t$$, c.relname), false, true, $$$$)))[1] from pg_class c where c.relnamespace = $$public$$::regnamespace and c.relkind = $$r$$ order by 1'
funcs='select count(*), md5(string_agg(pg_get_functiondef(p.oid) || coalesce(p.proacl::text, chr(45)), chr(10) order by p.oid::regprocedure::text)) from pg_proc p where p.pronamespace = $$public$$::regnamespace'
rls='select count(*) from pg_class where relnamespace = $$public$$::regnamespace and relkind = $$r$$ and relrowsecurity'
run -d postgres -c "drop database if exists $target with (force)" -c "create database $target template template0"
trap 'run -d postgres -c "drop database if exists $target with (force)"' EXIT
docker exec "$db" bash -c "pg_dump -U supabase_admin -Fc -n public -n auth -n extensions postgres >/tmp/drill.dump && pg_restore -U supabase_admin -d $target --clean --if-exists /tmp/drill.dump; s=\$?; ls -l /tmp/drill.dump | awk '{print \"備份大小\", \$5}'; rm -f /tmp/drill.dump; exit \$s"
for q in "$sums" "$funcs" "$rls" 'select count(*), md5(string_agg(id::text, chr(10) order by id)) from auth.users'; do
  a=$(run -d postgres -c "$q"); b=$(run -d "$target" -c "$q")
  [ "$a" = "$b" ] || { echo "不一致"; diff <(echo "$a") <(echo "$b"); exit 1; }
  echo "$a"
done
echo "還原後完全一致"
