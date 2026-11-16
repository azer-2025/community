#!/usr/bin/env bash
# 测试服务器一键部署：拉代码 → 构建镜像 → 迁移数据库、建存储桶 → 重启 → 健康检查
# 用法（在服务器的仓库目录里）：bash deploy/deploy.sh [分支，默认 main]
# 首次部署前的准备见 docs/deploy.md
# 合并到 main 后由 GitHub Actions 自动调用（.github/workflows/deploy.yml，A2-05）。
#
# 脚本分两段跑：第一段拉代码并切到目标版本，然后用切换后的新脚本 exec 第二段（构建、迁移、重启）。
# 切版本会改写这个文件本身，而 bash 是边读边执行的，不分段的话一次部署会混着跑新旧两版脚本。
# 整个脚本包在 main 函数里，bash 先读完整个函数再执行，切版本时正在跑的这一段不受影响。
set -euo pipefail

main() {
cd "$(dirname "$0")/.."
ref="${1:-main}"

if [ ! -f .env ]; then
  echo "缺少 .env：先 cp .env.example .env，改好 POSTGRES_PASSWORD、DATABASE_URL 里的密码、SECRET_KEY、SERVICE_TOKEN 和 STORAGE_ 开头的几项" >&2
  exit 1
fi
public_url="$(grep -E '^STORAGE_PUBLIC_URL=' .env | cut -d= -f2- || true)"
case "$public_url" in
  "" | *://127.* | *://localhost* | *://storage | *://storage[:/]*)
    echo ".env 里的 STORAGE_PUBLIC_URL=「$public_url」手机访问不到：填 http://服务器IP:9000（见 docs/deploy.md）" >&2
    exit 1
    ;;
esac
# 测试服务器开着 DEV_MODE=1、端口对公网，服务令牌不能用仓库里公开的默认值，否则谁都能调内部接口（A2-07）
service_token="$(grep -E '^SERVICE_TOKEN=' .env | cut -d= -f2- || true)"
if [ -z "$service_token" ] || [ "$service_token" = "dev-service-token" ]; then
  echo ".env 里没有设 SERVICE_TOKEN 或还是开发默认值：填 openssl rand -hex 32 生成的随机串（见 docs/deploy.md）" >&2
  exit 1
fi
# 运营端开放接口能替居民下单、看订单（D-115），令牌同样不能用仓库里公开的默认值
operator_token="$(grep -E '^OPERATOR_TOKEN=' .env | cut -d= -f2- || true)"
if [ -z "$operator_token" ] || [ "$operator_token" = "dev-operator-token" ]; then
  echo ".env 里没有设 OPERATOR_TOKEN 或还是开发默认值：填 openssl rand -hex 32 生成的随机串（见 docs/deploy.md）" >&2
  exit 1
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "服务器上的仓库有未提交的改动，不能部署；改动应该走 PR，先看 git status" >&2
  exit 1
fi

if [ "${HYS_DEPLOY_FETCHED:-}" != "$ref" ]; then
  echo "==> 拉取 origin/$ref"
  git fetch --quiet origin "$ref"
  git checkout --quiet --detach FETCH_HEAD
  echo "    $(git log -1 --format='%h %s')"
  # 用刚切换到的新版本脚本跑后面的步骤
  HYS_DEPLOY_FETCHED="$ref" exec bash deploy/deploy.sh "$ref"
fi

echo "==> 构建镜像（中台、运营端、MCP）"
docker compose build app operator mcp-gateway

echo "==> 迁移数据库、建存储桶（用新镜像，失败则不替换正在运行的服务）"
docker compose up -d --wait postgres storage
docker compose run --rm --no-deps app python -m alembic upgrade head
docker compose run --rm --no-deps app python -m app.storage.cli init
docker compose run --rm --no-deps app python -m app.ai.faces download --if-missing

echo "==> 重启服务"
docker compose up -d --wait

# 业务 MCP 的工具清单每次部署重读一遍，工具改了网关才转发得到（mcp/README.md「服务要先登记」）
echo "==> 登记 AI 店长的工具（hys-shop）"
docker compose exec -T app python -m app.agent.register hys-shop http://mcp-shop:8205/mcp --title "AI 店长" --owner B

port="$(grep -E '^APP_PORT=' .env | cut -d= -f2 || true)"
echo "==> 健康检查：$(curl -fsS "http://127.0.0.1:${port:-8100}/api/health")"
op_port="$(grep -E '^OPERATOR_PORT=' .env | cut -d= -f2 || true)"
echo "==> 运营端健康检查：$(curl -fsS "http://127.0.0.1:${op_port:-8300}/api/health")"
echo "部署完成：$(git log -1 --format='%h %s')"
}

main "$@"
