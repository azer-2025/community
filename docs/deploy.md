# 测试服务器部署

测试服务器：39.103.58.134（D-011），代码目录 `/opt/hys-community`，后台 `http://39.103.58.134:8100`（端口以服务器 `.env` 的 `APP_PORT` 为准）。服务器密码、数据库密码、密钥都不写进仓库。

**切换到正式环境（`DEV_MODE=0`）之前，先看 [docs/dev-mode-off-checklist.md](dev-mode-off-checklist.md)**：关掉演示模式会连锁影响启动校验、登录方式、数据来源和支付渠道，清单里按「起得来 → 登得进 → 看得见 → 能用」分阶段列出了要补的东西。

## 日常部署：合并到 main 后自动部署（A2-05）

PR 合并到 `main` 后，GitHub Actions 的 `deploy` workflow（`.github/workflows/deploy.yml`）自动 SSH 到服务器部署，几分钟内测试环境就是新版本（实测：从 11-03 的版本一次更新到 b52e906，含重装依赖、首次起存储，共 158 秒；代码没变时 17 秒）。在 GitHub 的 Actions 页能看到每次部署的完整输出；部署失败这个 workflow 显示红叉。连着合并几个 PR 会排队依次部署。

脚本依次做：拉取 `origin/main` → 构建镜像 → 用新镜像迁移数据库、建对象存储的桶（`python -m app.storage.cli init`，已有的不动） → 重启服务 → 健康检查。任何一步失败就停下，迁移失败时正在运行的旧服务不受影响。

手动部署（重新部署、部署分支、回退）：

```bash
ssh root@39.103.58.134 "bash /opt/hys-community/deploy/deploy.sh"   # 或在 Actions 页对 deploy 点 Run workflow
```

- 部署某个分支给对方先看：`deploy.sh b/resident-h5`。注意下一次合并 `main` 会自动部署回 `main`。
- 回到某个提交：`deploy.sh <提交号>`。如果那之后加过迁移，要先在容器里 `python -m alembic downgrade <版本>`，否则旧代码对不上新表结构会拒绝启动。
- 看日志：`cd /opt/hys-community && docker compose logs -f app`

### 自动部署怎么接的

- 部署密钥：一把专用的 ed25519 密钥，私钥只放在 GitHub 仓库 Settings → Secrets and variables → Actions 的 `DEPLOY_SSH_KEY`，公钥在服务器 `/root/.ssh/authorized_keys`。
- 公钥那一行锁成一条命令，Actions 传什么命令都会被忽略，也不能开 shell、转发端口（`restrict`）；`flock` 保证同一时间只有一次部署：

  ```
  restrict,command="flock -w 900 /run/hys-deploy.lock bash -c 'cd /opt/hys-community && git fetch -q origin main && git checkout -q --detach FETCH_HEAD && exec bash deploy/deploy.sh main'" ssh-ed25519 AAAA… github-actions-deploy@hys-community
  ```

  先切到最新提交再执行脚本，跑的一定是新版本的 `deploy.sh`（脚本自己也分两段，手动跑时同样不会新旧混跑，见脚本开头注释）。
- 服务器的 SSH 主机公钥写在 workflow 里（`HOST_KEY`），连错服务器会直接失败。服务器重装或换 IP 后要更新它和 `authorized_keys`。
- 换密钥：本机 `ssh-keygen -t ed25519 -N "" -f deploy_key`，`gh secret set DEPLOY_SSH_KEY < deploy_key`，把服务器 `authorized_keys` 里那一行的公钥换成 `deploy_key.pub`，然后删掉本机的 `deploy_key`。

## 部署到 `deploy-ai-shop` 演示分支时注意（D-235 钱链路实操记录）

服务器 `/opt/hys-community` 默认停在 `deploy-ai-shop`，比 `main` 多 39 个提交（社区优选、社区治理、社区招聘、能人上传等）。把基于 `main` 的功能分支拉上去演示时：

1. **不要直接 checkout 功能分支**，那会把 `deploy-ai-shop` 上那些演示功能全退掉。建临时分支合并：

   ```bash
   cd /opt/hys-community
   git branch -f deploy-xxx-test HEAD && git checkout deploy-xxx-test
   git merge --no-ff origin/b/xxx
   ```

2. **迁移版本号会撞车**。`deploy-ai-shop` 自己占用了 0057～0061（`opc_course`、`select`、`gov`、`career_community`、`opc_photos`），`main` 上的下一个号是 0057，两边必然重复。合并后把功能分支的迁移改成接在 `deploy-ai-shop` 链尾之后（这次是 `0057` → `0062`，`down_revision` 改成 `0061`），并同步改文件名。校验只留一个 head：

   ```bash
   cd backend && python3 -c "import ast,glob;revs={}
   for p in glob.glob('migrations/versions/*.py'):
       t=ast.parse(open(p,encoding='utf-8').read());r=d=None
       for n in t.body:
           if isinstance(n,ast.AnnAssign) and getattr(n.target,'id',None) in ('revision','down_revision'):
               v=ast.literal_eval(n.value) if n.value else None
               r,d=(v,d) if n.target.id=='revision' else (r,v)
       if r: revs[r]=d
   print(sorted(set(revs)-{d for d in revs.values() if d}))"
   ```

   仓库里的 `b/shop-money` 保持基于 `main` 的 `0057`（PR 用），只在部署分支上重编号，两边各自正确。

3. **磁盘容易满**。服务器 40G 常年 90%+，构建前端（三个 `npm ci`）+ 拉 Python 基础镜像要 3～5G。先运行仓库的保守清理脚本：

   ```bash
   bash deploy/disk-guard.sh
   ```

   脚本只删除 `hys-community-app/operator/mcp` 的非 `latest` 标签和 7 天以前的构建缓存，不删除容器、数据卷或其他项目镜像。达到 90% 时还会清空所有可重建的 Docker 构建缓存；仍达到 90% 时服务失败供监控告警。可安装 `deploy/systemd/hys-disk-guard.{service,timer}` 每日检查。

4. **Docker Hub 拉基础镜像可能卡死**（`python:3.12-slim` 某层停在 5MB/12MB 十几分钟不动，构建进程活着但缓存不涨）。变通：用服务器上已有的同版本镜像当基础，跳过下载：

   ```bash
   docker build --build-arg PYTHON_IMAGE=hys-community-app \
     --build-arg NPM_REGISTRY=https://registry.npmmirror.com/ \
     --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple \
     -t hys-community-app:new -f Dockerfile .
   ```

   **注意：不要拿 `hys-community-app:latest` 当基础镜像**。它自己带着上一版的 `/app/backend`，`COPY backend/ ./` 只是往上叠，**旧文件会留下来**——实测合并分支后容器一直起不来，报「多个迁移 head」（旧的 `0057_shop_money.py` 和新删掉的代码同时存在），而 `--no-cache`、`DOCKER_BUILDKIT=0`、清构建缓存都消不掉，因为文件就是继承来的。

   正确做法二选一：

   - **先拉官方镜像再构建**（网络恢复后推荐，验证过干净）：

     ```bash
     docker pull python:3.12-slim
     docker build --build-arg PYTHON_IMAGE=python:3.12-slim \
       --build-arg NPM_REGISTRY=https://registry.npmmirror.com/ \
       --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple \
       --build-arg APT_MIRROR=http://mirrors.aliyun.com \
       -t hys-community-app:new -f Dockerfile .
     ```

   - **非要用旧镜像当基础时**，构建完必须验证一遍：`docker run --rm --entrypoint sh <新镜像> -c 'ls /app/backend/migrations/versions/'`，确认里面没有本该删掉的文件。

5. **部署前备份数据库**（迁移会改表结构）：

   ```bash
   docker exec hys-community-postgres-1 sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > /opt/hys-backup/hys-$(date +%Y%m%d-%H%M).sql
   ```


## 首次部署（只做一次）

1. 服务器装好 Docker（含 `docker compose` v2.20 以上：`docker-compose.yml` 用 `include` 引入 `deploy/compose/` 下各服务）和 git，阿里云安全组入方向放行后台端口（默认 TCP 8100）、对象存储端口（默认 TCP 9000，手机直传照片要直连）和运营端端口（默认 TCP 8300，D-115）。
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
   改 `.env`：`POSTGRES_PASSWORD` 和 `DATABASE_URL` 里的密码换成同一个随机密码，`SECRET_KEY`、`STORAGE_SECRET_KEY`、`SERVICE_TOKEN`、`OPERATOR_TOKEN` 换成随机长字符串（`openssl rand -hex 32`；`SERVICE_TOKEN` 没设或还是开发默认值，部署脚本会拒绝，因为测试服务器开着开发模式、端口对公网），`STORAGE_PUBLIC_URL` 必填 `http://<服务器 IP>:9000`（没填 compose 不启动，填 `127.0.0.1`、`localhost`、`storage` 部署脚本会拒绝，见 `docs/storage.md`）；测试环境保留 `DEV_MODE=1`；国内拉镜像慢就打开文件末尾的镜像源几行。
   数据库卷第一次创建后再改 `POSTGRES_PASSWORD` 不会生效，要改密码得进库里改。
4. 先单独起一次对象存储，确认镜像拉得下来、健康检查能过、数据卷能写（命令见 `docs/storage.md`「服务器」）。存储起不来中台也起不来，先在这一步排掉。
5. 部署：`bash deploy/deploy.sh`，看到「部署完成」后浏览器打开后台，用演示账号登录。

## 人脸模型（相册人物识别，D-116）

部署脚本每次都跑 `python -m app.ai.faces download --if-missing`：第一次从 `FACE_MODEL_URL`（默认 insightface 的 GitHub Release，约 120 MB 的 buffalo_s.zip）下载，只取两个模型，核对 sha256 后放进 Docker 卷 `face-models`；以后都已经有了，直接跳过。服务器连 GitHub 慢的话，可以在 `.env` 里把 `FACE_MODEL_URL` 换成镜像地址，或者先把 `det_500m.onnx`、`w600k_mbf.onnx` 拷进卷里：

```bash
docker run --rm -v hys-community_face-models:/m -v "$PWD":/src alpine cp /src/det_500m.onnx /src/w600k_mbf.onnx /m/
```

模型的许可证仅限非商业研究用途，正式上线前要换模型或买授权（见 D-116）。

## 中文字体与视频（AI 生成标识，D-117）

作品上的「AI 生成」标识和贺卡上的字用思源黑体、宋体，镜像构建时 `apt-get install fonts-noto-cjk`（约 100 MB）。国内服务器在 `.env` 里填 `APT_MIRROR=http://mirrors.aliyun.com`，不然从 Debian 官方源下会很慢。字体不在 `/usr/share/fonts/opentype/noto` 的环境（如 Windows 本机），把 `FONT_DIR` 指到思源字体目录，不然绘画作品存不下来（报「缺字体」）。

视频加标识用 `imageio-ffmpeg` 自带的 ffmpeg，跟着 `requirements.txt` 装，不用另装。

测试服的模拟支付使用 `PAYMENT_CHANNEL=mock` 和 `DEV_MODE=1`。居民 App 自营冲印的微信支付使用独立开关和正式环境，见 [居民 App 微信支付](resident-app-wechat-pay.md)。

## 操作日志里的 IP

后台操作日志（B2-07）记的是直连中台的地址。

- 现在测试服务器上浏览器直连 8100，记到的就是用户的真实 IP，不用配置。
- 以后后台前面加了 nginx 等转发服务器：在 `.env` 里填 `FORWARDED_ALLOW_IPS=<转发服务器连中台的地址>`（容器里看到的地址，一般是 Docker 网桥网关，如 `172.17.0.1`），重新部署。uvicorn 只信任这个地址发来的 `X-Forwarded-For`，不填就记成转发服务器的地址。
- 后台端口还直接对公网时不要填，更不要填 `*`：谁都能在请求头里写一个假 IP。

## 邻里社区、附近商圈的演示照片（D-118）

演示帖子、店铺的照片是 AI 生成的，不进仓库，测试服务器上放在仓库的 `backend/data/demo-photos/`（`backend/data/` 不进 git，部署、换分支都不会动它）。`deploy/compose/app.yml` 把它只读挂进容器的 `/app/backend/data/demo-photos`（即 `DEMO_PHOTOS_DIR` 的默认值），重建容器不丢，不用再 `docker compose cp`（D-234）。第一次放照片：

```bash
mkdir -p backend/data/demo-photos && cp /path/to/demo-photos/*.jpg backend/data/demo-photos/
docker compose up -d app   # 原来没有这个挂载的容器要重建一次才挂上
```

已有数据的库补灌：

```bash
docker compose exec -T -w /app/backend -e PYTHONPATH=/app/backend app python -m app.seed.nearby
```

两个域都没有数据时才灌，重复跑不会重复灌。目录里没有照片时（本地起 compose 会挂进来一个空目录）只灌求助和不带照片的店铺。

邻里闲置（`idle-*.jpg`，每件一张）、宠物管家（`pet-orange-cat-0`、`pet-corgi-0`）的演示照片也从这个目录读，只在库为空灌演示数据时写进去；目录不在时闲置按分类显示图标、宠物显示默认头像。

## 周边好店、AI 店长、营销内容的演示数据（D-215、D-216）

库是在加订单、经营报告、营销推送这些表之前灌的演示数据时（测试服务器就是），补灌：

```bash
docker compose exec -T -w /app/backend -e PYTHONPATH=/app/backend app python -m app.seed.shop
```

补上后加的两家商户（好邻居便利店、周记卤味）和门店缺的商品；还没有订单的门店灌近 5 周订单；收银数据、营销内容整个没有时才灌；最近 3 天的 8 点推送推过的不重推。重复跑不会重复灌。

门店在邻里社区的帖子（商户端「社区」的笔记、动态）要配照片，补灌前先按上一节把照片放进 `backend/data/demo-photos/`，没有照片时这一项跳过。

灌完以后不用再管日期（D-227）：`DEV_MODE=1` 时定时任务 `shop.demo_roll` 每 30 分钟把演示商户的订单、评价、收银数据、排号预约、优惠券补到现在，停了几天再起会把中间的日子补上。后台「定时任务」里能看每次补了多少。

## AI 店长（MCP 网关 + hys-shop，D-226）

商户端首页和 AI 店长对话：中台把每句话交给 AI 店长智能体，智能体经 MCP 网关（容器 `mcp-gateway`）调 hys-shop（容器 `mcp-shop`）查店里的数据。两个容器由 `deploy/compose/mcp.yml` 起，只在容器网络里访问，不对外开端口；每次部署 `deploy/deploy.sh` 会重读一遍 hys-shop 的工具清单。

首次（只做一次）：签一个只能调 hys-shop 的智能体令牌，连同网关地址写进 `.env`，再重启中台。令牌只打印一次，直接写进文件、不要贴到别处：

```bash
cd /opt/hys-community
docker compose up -d --wait mcp-gateway mcp-shop
docker compose exec -T app python -m app.agent.register hys-shop http://mcp-shop:8205/mcp --title "AI 店长" --owner B
echo "MCP_GATEWAY_URL=http://mcp-gateway:8200/mcp" >> .env
echo "SHOP_MANAGER_TOKEN=$(docker compose exec -T app python -m app.agent.token AI店长 hys-shop | tail -1)" >> .env
docker compose up -d --wait app
```

居民端和中台业务的文本 AI 统一读取 `.env` 里的 `ICTREK_API_KEY`，默认地址为
`https://ai.ictrek.com/v1`、模型为 `glm-5.3/pro`。只配旧变量名 `DEEPSEEK_API_KEY` 时，法律咨询、AI 问诊、
家庭规划、学习规划、作文批改和写作等接口会返回 503。运营端自己的 AI 店长配置仍可单独使用
`DEEPSEEK_API_KEY`、`DEEPSEEK_BASE_URL` 和 `DEEPSEEK_MODEL`。

没配好时商户端对话回「AI 店长暂时不能用」（503）。令牌在管理后台「审计与计量 → 智能体令牌」能看到、停用，每次调用记在「审计日志」。
