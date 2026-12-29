#!/usr/bin/env bash
# 用 Playwright 官方映像檔裡的瀏覽器跑測試（這台電腦不用另外裝瀏覽器）。
cd "$(dirname "$0")/.."
docker ps -q -f name=repopulse-pw | grep -q . || docker run -d --rm --init --network host -v "$PWD/node_modules:/pw/node_modules:ro" --name repopulse-pw mcr.microsoft.com/playwright:v1.66.0-noble node /pw/node_modules/playwright/cli.js run-server --port 3333 --host 127.0.0.1 >/dev/null
for _ in $(seq 20); do (echo >/dev/tcp/127.0.0.1/3333) 2>/dev/null && ok=1 && break; sleep .5; done
[ -n "$ok" ] || { echo "瀏覽器沒有啟動"; exit 1; }
PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:3333/ npx playwright test "$@"
