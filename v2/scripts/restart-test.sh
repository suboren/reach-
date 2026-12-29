#!/usr/bin/env bash
# 重新編譯並啟動本機測試網站（只停掉自己開的 3000 和 4010 埠）。
cd "$(dirname "$0")/.." && . scripts/local-env.sh
[ -f /tmp/repopulse-serve.pid ] && kill "$(cat /tmp/repopulse-serve.pid)" 2>/dev/null; sleep 1
[ "$1" = "--no-build" ] || npx next build >/tmp/build.log 2>&1 || { tail -30 /tmp/build.log; exit 1; }
nohup node scripts/serve-test.ts >/tmp/serve.log 2>&1 & echo $! >/tmp/repopulse-serve.pid
for _ in $(seq 40); do curl -sf localhost:3000/api/health >/dev/null && curl -sf localhost:4010/__control >/dev/null && echo ready && exit 0; sleep .3; done
tail -20 /tmp/serve.log; exit 1
