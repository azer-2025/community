# 对象存储

照片、录音、视频等文件存在对象存储里，不进数据库、不放中台的磁盘。存储用兼容 S3 的 RustFS（D-100），中台用 boto3 调用。负责人 A（A1-48、A1-49）。

## 桶：一个服务一个

一个服务一个文件 `backend/app/storage/buckets/<域>.py`，文件名就是后端域名，写一个 `BUCKET = Bucket(...)`。新增服务只加文件，不改别的文件（B 的服务也在这里加自己的文件，归属照 `docs/ownership.md`）。桶名 = `STORAGE_BUCKET_PREFIX`（默认 `hys-`）+ 域名，下划线换成连字符。

| 桶 | 存什么 | 负责 | 写入方式 | 单个上限 | 类型 |
|---|---|---|---|---|---|
| `hys-tickets` | 报修照片：居民报修、师傅完工拍的照片 | A | 前端直传 | 10 MB | JPEG、PNG、WebP |
| `hys-album` | AI 相册：居民上传的家庭照片 | A | 前端直传 | 20 MB | 同上 |
| `hys-merchant` | 商户入驻：营业执照照片 | B | 前端直传 | 10 MB | 同上 |
| `hys-study` | 成长伙伴：孩子拍的题目照片（保存 7 天） | B | 前端直传 | 10 MB | 同上 |
| `hys-medication` | 用药提醒：药盒、药单照片 | A | 前端直传 | 10 MB | 同上 |
| `hys-health` | AI 问诊：症状、检查单照片 | A | 前端直传 | 10 MB | 同上 |
| `hys-vault` | 家庭机密证件箱（BE-28） | A | 中台校验后仅写 AES-256-GCM 密文 | 20 MB 原件 | JPEG、PNG、WebP、PDF |
| `hys-security-home` | 家庭安防：告警抓拍的图片和短视频 | A | 中台写入 | 50 MB | 图片、MP4 |
| `hys-patrol` | 视频巡检：事件截图和片段 | A | 中台写入 | 100 MB | 图片、MP4 |
| `hys-ai` | 多模态模型：生成的图片、视频，待识别的录音 | A | 中台写入 | 200 MB | 图片、MP4、WAV、MP3、M4A |
| `hys-office` | AI 办公助手：会议录音（分片直传）和转码后的音频（中台写入） | A | 前端分片直传 | 2000 MB | WAV、MP3、M4A、MP4 |
| `hys-enterprise-kb` | 企业知识库：企业上传的制度、手册、表格 | A | 前端直传 | 50 MB | PDF、Word（docx）、Excel（xlsx）、txt |
| `hys-drawing` | AI 绘画：居民上传的照片、生成的头像和贺卡 | B | 前端直传，作品由中台写入 | 10 MB | 同上 |
| `hys-marketing` | 营销内容：AI 生成的配图（D-216） | B | 中台写入 | 10 MB | 同上 |
| `hys-shop` | AI 店长：商户拍的商品照片（D-225） | B | 中台写入 | 10 MB | 同上 |
| `hys-swap` | 邻里闲置：闲置物品照片（D-132） | A | 中台写入（从居民上传的照片转存） | 10 MB | 同上 |
| `hys-idphoto` | 证件照：居民自拍、生成的证件照和形象照（D-132） | A | 中台写入 | 10 MB | 同上 |
| `hys-memoir` | 家族回忆录：章节配的老照片（D-132） | A | 中台写入（从居民上传或 AI 相册转存） | 20 MB | 同上 |
| `hys-companion` | 老人陪伴：子女给老人的语音留言（D-134） | A | 中台写入 | 5 MB | WAV、MP3、M4A（浏览器录的 WebM、Ogg 也收） |
| `hys-opc` | 接单赚钱：手艺人的本人照片、作品、资质证书（D-149，证书只给本人和社区运营看） | A | 前端直传，中台压大图和缩略图 | 15 MB | JPEG、PNG、WebP |

最新的以代码为准：`python -m app.storage.cli buckets`。暂不收 HEIC：电脑上的浏览器显示不了，后台看报修照片会是破图；iPhone 在网页里选照片一般会自动转成 JPEG。缩略图（A2-66）能把 HEIC 转成 JPEG 后再加回来（Issue #73 S4）。桶都是私有的：不带签名的链接一律 403。支持浏览器直读的服务由中台发放 10 分钟有效的临时链接。

家庭证件桶的附件必须从 `/api/vault/items/{item_id}/content` 持居民令牌读取。桶禁用直传、分片预签名和下载签名，通用命令行也无法把原件写入该桶。照常通过 `python -m app.storage.cli init` 创建私有桶。

## 前端直传：三步

文件从手机直接传到存储，不经过中台，大文件不占中台的带宽和内存。

1. **申请**：`POST /api/storage/uploads`，带登录令牌：
   ```json
   {"service": "tickets", "filename": "IMG_0012.jpg", "content_type": "image/jpeg", "size": 2345678}
   ```
   `content_type`、`size` 就是浏览器 `File` 对象的 `type`、`size`。中台按这个服务的桶检查类型和大小，不合格返回 400 和中文提示（如「文件不能超过 10 MB」）。合格就记一条上传记录（表 `stored_file`），返回：
   ```json
   {"id": 12, "url": "http://<存储地址>/hys-tickets", "fields": {"key": "2026/11/04/<随机>.jpg", "Content-Type": "image/jpeg", "policy": "…", "x-amz-signature": "…"}, "expires_in": 600}
   ```
2. **直传**：把 `fields` 里的字段原样放进 `FormData`，**文件放最后**（字段名 `file`），`POST` 到 `url`。成功返回 204。存储会按签名拒绝：换了路径、换了类型、大小和申请时不一样、超过 10 分钟，返回 400 / 403 和 XML 错误。
3. **确认**：`POST /api/storage/uploads/{id}/complete`。中台读存储里的文件，核对大小、类型，再按文件开头几个字节认真实类型（防止把网页、脚本改名成 .jpg 传上来），不符就从存储删掉并返回 400。通过后返回文件信息和一个临时链接 `url`。

业务接口（报修、相册……）只收确认过的文件 `id`，不收存储地址。照着写的例子：`backend/app/storage/demo.html`（开发模式下打开 `/api/dev/storage/demo`，用同一浏览器里后台登录的令牌）。

上面两个接口给后台账号用，按 `staff:<id>` 记上传人。居民端的服务不直接调它们，而是在自己的接口里调 `app/services/storage.py` 的同样两步（`start_upload`、`finish_upload`），先做本服务的检查，按 `resident:<id>` 记上传人。例子是相册：`POST /api/album/uploads` 先查格式和家庭空间，`POST /api/album/photos` 确认后读 EXIF、生成缩略图（A2-32、A2-35，`docs/rules/album.md`）。

还没做的：没确认的上传（申请了没传、传了没确认、分片传了一半不传了）的定时清理；按户、按用户的访问控制（A2-65）；缩略图做成公共能力（A2-66，相册先在 `app/services/album.py` 里自己生成）。

## 大文件：分片上传

几百 MB 的文件（会议录音）用 S3 分片上传：切成小块并行直传，断网后只重传没传完的片。例子是办公助手（A2-60，`app/services/office.py`、`docs/rules/office.md`）：

1. **申请**：业务接口里调 `services/storage.py` 的 `start_multipart`，检查类型、大小，在存储端开一个分片上传（UploadId 记在 `stored_file.multipart_id`）。
2. **要链接**：`part_plan(file, 分片字节数, 链接秒数)` 返回一共几片、已经传了哪些、没传的每片一个 PUT 链接。浏览器 `PUT` 这一片的字节到链接上，成功返回 200。链接过期、断网、关了页面重开，都再调一次 `part_plan` 接着传。
3. **合并并确认**：`finish_multipart` 让存储端列出已传的分片，核对每片都在、总大小对，合并成一个文件，再和表单直传一样按文件头核对类型，不符就删掉。

浏览器只管 PUT，不用读响应里的 ETag（合并时中台自己向存储要）；所以跨域只要允许 `PUT`，`python -m app.storage.cli init` 已给直传桶配上。分片除最后一片外不能小于 5 MB（S3 的规定）。

## 中台自己读写

```python
from app.storage import client
from app.storage.buckets import BUCKETS

bucket = BUCKETS["security_home"]
key = client.new_key("image/jpeg")          # 2026/11/04/<随机>.jpg，按北京日期分目录
client.put_file(bucket, key, path, "image/jpeg")
data = client.read(bucket, key)
url = client.temp_link(bucket, key)          # 给前端显示，10 分钟有效
```

命令行（在 `backend` 目录）：

```bash
python -m app.storage.cli init                              # 建还没有的桶、设好跨域；已有的不动
python -m app.storage.cli buckets                           # 各服务的桶和限制
python -m app.storage.cli put tickets 漏水.jpg               # 上传，打印文件 id 和路径
python -m app.storage.cli get tickets 2026/11/04/xxx.jpg --out 下载.jpg
python -m app.storage.cli link tickets 2026/11/04/xxx.jpg   # 临时链接
python -m app.storage.cli ls tickets --prefix 2026/11/
```

## 配置

| 变量 | 默认 | 说明 |
|---|---|---|
| `STORAGE_ENDPOINT` | `http://127.0.0.1:9000` | 中台连存储的地址；compose 里固定为 `http://storage:9000` |
| `STORAGE_PUBLIC_URL` | 同 `STORAGE_ENDPOINT`；compose 里必填 | 手机直传、临时链接用的地址，必须是浏览器能访问到的，如 `http://39.103.58.134:9000`。临时链接把主机名算进了签名，填错了链接打不开。compose 里没填就不启动；`deploy.sh` 遇到 `127.0.0.1`、`localhost`、`storage` 拒绝部署 |
| `STORAGE_ACCESS_KEY`、`STORAGE_SECRET_KEY` | `hysdev`、`hysdev-secret` | 存储的账号密钥，compose 同时用它们启动 RustFS。`DEV_MODE=0` 时还用默认密钥，中台拒绝启动 |
| `STORAGE_BUCKET_PREFIX` | `hys-` | 桶名前缀；测试用 `hys-test-` |
| `STORAGE_CORS_ORIGINS` | `*` | 允许直传的网页来源，逗号分隔；`init` 时写进各直传桶的跨域设置。`DEV_MODE=0` 时不能是 `*`，否则中台拒绝启动 |
| `STORAGE_PORT` | `9000` | compose 里存储对外的端口 |

## 本地运行（Windows）

不用 Docker，直接跑 RustFS 的 Windows 版：

1. 从 https://github.com/rustfs/rustfs/releases/tag/1.0.4 下载 `rustfs-windows-x86_64-v1.0.4.zip`，解压出 `rustfs.exe`，比如放到 `%LOCALAPPDATA%\hys-rustfs\bin\`。
2. 启动（数据放 `%LOCALAPPDATA%\hys-rustfs\data`，密钥用开发默认值）：
   ```powershell
   $d = "$env:LOCALAPPDATA\hys-rustfs"
   $env:RUSTFS_ACCESS_KEY = 'hysdev'; $env:RUSTFS_SECRET_KEY = 'hysdev-secret'
   & "$d\bin\rustfs.exe" server --address 127.0.0.1:9000 "$d\data"
   ```
   `http://127.0.0.1:9000/health/ready` 返回 200 就是好了。
3. 建桶：`cd backend; python -m app.storage.cli init`。

跑连真存储的测试：`$env:STORAGE_TEST_ENDPOINT='http://127.0.0.1:9000'; python -m pytest -q tests/test_storage.py`（测试用 `hys-test-` 开头的桶，不碰开发数据）。没设这个变量时这几条跳过；CI 的 `backend-test` 起了一个 RustFS，每次都跑。

## 服务器

`deploy/compose/storage.yml` 起 RustFS，数据在 Docker 数据卷 `hys-community_storagedata`。`deploy/deploy.sh` 每次部署先起存储，再跑 `init` 建桶。服务器 `.env` 要配好 `STORAGE_SECRET_KEY`、`STORAGE_PUBLIC_URL`，阿里云安全组放行 9000 端口（手机要直连）。

中台 `depends_on` 存储健康，存储起不来中台也起不来。第一次在服务器上部署前，先单独起一次存储，确认镜像拉得下来、健康检查能过、数据卷能写（Issue #73 S1）：

```bash
docker compose up -d --wait storage            # 拉镜像、等 /health/ready 返回 200；国内拉不下来就在 .env 里用 STORAGE_IMAGE 换镜像地址
docker compose exec storage sh -c 'touch /data/.probe && rm /data/.probe && echo 数据卷可写'
```

### 上 HTTPS 以后（A1-18）

https 的页面往 http 地址提交表单、加载图片属于混合内容，浏览器会拦下。上域名和 HTTPS 时，存储也要有 https 地址：单独一个子域名（如 `files.<域名>`）由 nginx 反向代理到 9000，`STORAGE_PUBLIC_URL` 改成这个地址，`STORAGE_CORS_ORIGINS` 改成居民端、后台的 https 地址，再跑一次 `init` 更新跨域设置（Issue #73 S3）。反向代理要放开上传大小（`client_max_body_size` 不小于最大的桶上限 200 MB），保留 `Host` 头（临时链接的签名包含主机名）。
