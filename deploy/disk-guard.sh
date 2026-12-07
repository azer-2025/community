#!/usr/bin/env bash
# 保守清理本项目旧镜像和过期构建缓存。绝不删除数据卷、容器或正在使用的 latest 镜像。
set -euo pipefail

threshold="${HYS_DISK_THRESHOLD:-85}"
critical="${HYS_DISK_CRITICAL:-90}"
mount="${HYS_DISK_MOUNT:-/}"

usage() {
  df -P "$mount" | awk 'NR == 2 {gsub("%", "", $5); print $5}'
}

used="$(usage)"
echo "disk-guard: $mount usage=${used}% threshold=${threshold}% critical=${critical}%"
if (( used < threshold )); then
  exit 0
fi

mapfile -t old_images < <(
  docker image ls --format '{{.Repository}}:{{.Tag}}' |
    awk -F: '$1 ~ /^hys-community-(app|operator|mcp)$/ && $2 != "latest" {print}'
)
if (( ${#old_images[@]} )); then
  echo "disk-guard: removing ${#old_images[@]} old project image tag(s)"
  for image in "${old_images[@]}"; do
    docker image rm "$image" >/dev/null 2>&1 || echo "disk-guard: skipped active image $image"
  done
fi

echo "disk-guard: pruning unused build cache older than 7 days"
docker builder prune -f --filter 'until=168h' >/dev/null

used="$(usage)"
if (( used >= critical )); then
  echo "disk-guard: still critical, clearing all rebuildable Docker build cache"
  docker builder prune -f --all >/dev/null
  used="$(usage)"
fi

echo "disk-guard: final $mount usage=${used}%"
if (( used >= critical )); then
  echo "disk-guard: disk still critically full" >&2
  exit 1
fi
