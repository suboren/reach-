# 本機測試用設定，全部是假的或本機預設值。用法：source scripts/local-env.sh
export DO_NOT_TRACK=1 SUPABASE_TELEMETRY_DISABLED=1 NEXT_TELEMETRY_DISABLED=1
export FAKE_GITHUB_SECRET=local-test-secret
# 讓容器裡的登入服務連得到這台電腦上的假 GitHub
export FAKE_GITHUB_URL="http://$(docker network inspect bridge --format '{{(index .IPAM.Config 0).Gateway}}'):4010"
