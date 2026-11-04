# D-100 对象存储用 RustFS，不用 MinIO

- 日期：2026-11-04
- 决定：
  - 计划表 A1-48 写的「MinIO 部署」改用 RustFS（Apache 2.0，兼容 S3），镜像固定版本 `rustfs/rustfs:1.0.4`，配置在 `deploy/compose/storage.yml`。
  - 中台只按通用 S3 接口调用（boto3），不用任何 RustFS 专有接口；以后要换成 MinIO 商业版、阿里云 OSS 或其他兼容 S3 的存储，只改 `STORAGE_` 开头的环境变量和 compose，不改代码。
  - 一个服务一个桶，桶名 `hys-<域名>`；前端直传用 S3 的表单直传（POST Object + 签名策略），大小、类型、文件路径由存储端按签名强制检查，传完中台再按文件头核对真实类型。做法见 `docs/storage.md`。
- 理由：
  - MinIO 社区版 2025 年 10 月起不再发布镜像和安装包，2026 年 4 月仓库归档，2026 年 9 月 Docker Hub 上的 `minio/minio` 镜像被删除，现在拉不到，也不会再有安全修复。
  - RustFS 2026-09 发布 1.0 正式版，接口与 MinIO 一致，有 Linux、Windows 安装包和 Docker 镜像。表单直传的大小、类型限制曾有漏洞（CVE-2026-27607，1.0.0-alpha.83 修复），1.0.4 实测会拒绝超大小、改类型、改路径的上传（`backend/tests/test_storage.py`，CI 连真 RustFS 跑）。
  - 没选：自己从源码编译 MinIO（已归档，没有安全修复）；阿里云 OSS（按量收费、要开账号给密钥，本地开发仍要另跑一个兼容 S3 的服务；正式上线时可以再评估）；Garage（S3 接口覆盖最少）、SeaweedFS（表单直传等边角行为与 MinIO 差异较多）。
- 谁同意：A、B（B 在 PR #68 Approve）
- 关联：计划表 A1-48、A1-49，Issue #7、#73；`docs/storage.md`
