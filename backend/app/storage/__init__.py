"""对象存储（A1-48、A1-49，A）：兼容 S3 的 RustFS（D-100），中台用 boto3 读写。

- `buckets/`：一个服务一个桶，一个文件声明一个（新增服务只加文件）。
- `kinds.py`：允许上传的文件类型，按文件头校验真实类型。
- `client.py`：建桶、直传表单签名、传完校验、中台自己读写、临时链接。
- `cli.py`：命令行（建桶、上传、下载、列文件）。
- 直传接口在 `app/routers/storage.py`，上传记录在 `app/models/storage.py`。用法见 `docs/storage.md`。
"""
