# 测试服务器部署

测试服务器：39.103.58.134（D-011），代码目录 `/opt/hys-community`，后台 `http://39.103.58.134:8100`（端口以服务器 `.env` 的 `APP_PORT` 为准）。服务器密码、数据库密码、密钥都不写进仓库。

## 日常部署：一条命令

`main` 合并后，在自己电脑上执行：

```bash
ssh root@39.103.58.134 "bash /opt/hys-community/deploy/deploy.sh"
```

脚本依次做：拉取 `origin/main` → 构建镜像 → 用新镜像迁移数据库、建对象存储的桶（`python -m app.storage.cli init`，已有的不动） → 重启服务 → 健康检查。任何一步失败就停下，迁移失败时正在运行的旧服务不受影响。

- 部署某个分支给对方先看：`deploy.sh b/resident-h5`
- 回到某个提交：`deploy.sh <提交号>`。如果那之后加过迁移，要先在容器里 `python -m alembic downgrade <版本>`，否则旧代码对不上新表结构会拒绝启动。
- 看日志：`cd /opt/hys-community && docker compose logs -f app`

## 首次部署（只做一次）

1. 服务器装好 Docker（含 `docker compose` v2.20 以上：`docker-compose.yml` 用 `include` 引入 `deploy/compose/` 下各服务）和 git，阿里云安全组入方向放行后台端口（默认 TCP 8100）和对象存储端口（默认 TCP 9000，手机直传照片要直连）。
2. 生成只读部署密钥，让服务器能拉私有仓库：
   ```bash
   ssh-keygen -t ed25519 -N "" -f ~/.ssh/hys_deploy
   cat ~/.ssh/hys_deploy.pub   # 加到 GitHub 仓库 Settings → Deploy keys，不勾 Allow write access
   cat >> ~/.ssh/config <<'CFG'
   Host github-hys
     HostName github.com
     User git
     IdentityFile ~/.ssh/hys_deploy
   CFG
   git clone github-hys:azer-2025/community.git /opt/hys-community
   ```
3. 配置环境变量：
   ```bash
   cd /opt/hys-community
   cp .env.example .env
   ```
   改 `.env`：`POSTGRES_PASSWORD` 和 `DATABASE_URL` 里的密码换成同一个随机密码，`SECRET_KEY`、`STORAGE_SECRET_KEY` 换成随机长字符串（`openssl rand -hex 32`），`STORAGE_PUBLIC_URL` 必填 `http://<服务器 IP>:9000`（没填 compose 不启动，填 `127.0.0.1`、`localhost`、`storage` 部署脚本会拒绝，见 `docs/storage.md`）；测试环境保留 `DEV_MODE=1`；国内拉镜像慢就打开文件末尾的镜像源几行。
   数据库卷第一次创建后再改 `POSTGRES_PASSWORD` 不会生效，要改密码得进库里改。
4. 先单独起一次对象存储，确认镜像拉得下来、健康检查能过、数据卷能写（命令见 `docs/storage.md`「服务器」）。存储起不来中台也起不来，先在这一步排掉。
5. 部署：`bash deploy/deploy.sh`，看到「部署完成」后浏览器打开后台，用演示账号登录。
