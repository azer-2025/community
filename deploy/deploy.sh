#!/usr/bin/env bash
# 测试服务器一键部署：拉代码 → 构建镜像 → 迁移数据库、建存储桶 → 重启 → 健康检查
# 用法（在服务器的仓库目录里）：bash deploy/deploy.sh [分支，默认 main]
# 首次部署前的准备见 docs/deploy.md
set -euo pipefail

cd "$(dirname "$0")/.."
ref="${1:-main}"

if [ ! -f .env ]; then
  echo "缺少 .env：先 cp .env.example .env，改好 POSTGRES_PASSWORD、DATABASE_URL 里的密码、SECRET_KEY 和 STORAGE_ 开头的几项" >&2
  exit 1
fi
public_url="$(grep -E '^STORAGE_PUBLIC_URL=' .env | cut -d= -f2- || true)"
case "$public_url" in
  "" | *://127.* | *://localhost* | *://storage | *://storage[:/]*)
    echo ".env 里的 STORAGE_PUBLIC_URL=「$public_url」手机访问不到：填 http://服务器IP:9000（见 docs/deploy.md）" >&2
    exit 1
    ;;
esac
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "服务器上的仓库有未提交的改动，不能部署；改动应该走 PR，先看 git status" >&2
  exit 1
fi

echo "==> 拉取 origin/$ref"
git fetch --quiet origin "$ref"
git checkout --quiet --detach FETCH_HEAD
echo "    $(git log -1 --format='%h %s')"

echo "==> 构建镜像"
docker compose build app

echo "==> 迁移数据库、建存储桶（用新镜像，失败则不替换正在运行的服务）"
docker compose up -d --wait postgres storage
docker compose run --rm --no-deps app python -m alembic upgrade head
docker compose run --rm --no-deps app python -m app.storage.cli init

echo "==> 重启服务"
docker compose up -d --wait

port="$(grep -E '^APP_PORT=' .env | cut -d= -f2 || true)"
echo "==> 健康检查：$(curl -fsS "http://127.0.0.1:${port:-8100}/api/health")"
echo "部署完成：$(git log -1 --format='%h %s')"
