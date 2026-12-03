"""对象存储命令行（A1-48），在 backend 目录运行：

    python -m app.storage.cli init                        # 建还没有的桶、设好跨域（部署时 deploy.sh 会跑）
    python -m app.storage.cli buckets                     # 列出各服务的桶和限制
    python -m app.storage.cli put tickets 漏水.jpg         # 上传，打印文件 id 和桶里的路径
    python -m app.storage.cli get tickets 2026/11/04/xxx.jpg --out 下载.jpg
    python -m app.storage.cli link tickets 2026/11/04/xxx.jpg   # 10 分钟有效的临时下载链接
    python -m app.storage.cli ls tickets --prefix 2026/11/

连哪个存储看环境变量 STORAGE_ENDPOINT 等（docs/storage.md）。put 会记一条上传记录，数据库要先迁移到最新。
"""

import argparse
from pathlib import Path

from ..config import STORAGE_CORS_ORIGINS
from ..db import SessionLocal
from ..models.storage import UPLOAD_DONE, StoredFile
from ..schema import ensure_up_to_date
from ..timeutil import utcnow
from . import client
from .buckets import BUCKETS, Bucket
from .kinds import HEAD_BYTES, KINDS, sniff


def _bucket(service: str) -> Bucket:
    if service not in BUCKETS:
        raise SystemExit(f"没有「{service}」这个服务的桶，可选：{'、'.join(BUCKETS)}")
    return BUCKETS[service]


def _init(_) -> None:
    created = client.ensure_buckets(BUCKETS)
    print(
        f"新建 {len(created)} 个桶：{'、'.join(created) or '无'}；共 {len(BUCKETS)} 个，跨域来源 {STORAGE_CORS_ORIGINS}"
    )


def _buckets(_) -> None:
    for domain, b in BUCKETS.items():
        upload = "前端直传" if b.browser_upload else "中台写入"
        print(f"{b.name:24} {domain:14} {b.owner}  {upload}  ≤{b.max_mb} MB  {b.kinds_text()}  {b.label}")


def _put(args) -> None:
    bucket = _bucket(args.service)
    if bucket.encrypted_only:
        raise SystemExit("该存储桶只接受专用业务接口写入")
    path = Path(args.file)
    with path.open("rb") as f:
        content_type = sniff(f.read(HEAD_BYTES))
    if content_type not in bucket.kinds:
        raise SystemExit(f"{path.name} 不是这个桶允许的类型（{bucket.kinds_text()}）")
    size = path.stat().st_size
    if size > bucket.max_bytes:
        raise SystemExit(f"{path.name} 超过 {bucket.max_mb} MB")
    ensure_up_to_date()
    key = client.new_key(content_type)
    client.put_file(bucket, key, path, content_type)
    with SessionLocal() as db:
        f = StoredFile(
            service=args.service,
            key=key,
            filename=path.name,
            content_type=content_type,
            size=size,
            uploader="cli",
            status=UPLOAD_DONE,
            done_at=utcnow(),
        )
        db.add(f)
        db.commit()
        print(f"已上传 {KINDS[content_type].label} {size} 字节：文件 id {f.id}，{bucket.name}/{key}")


def _get(args) -> None:
    data = client.read(_bucket(args.service), args.key)
    out = Path(args.out or Path(args.key).name)
    out.write_bytes(data)
    print(f"已下载 {len(data)} 字节 → {out}")


def _link(args) -> None:
    bucket = _bucket(args.service)
    if bucket.encrypted_only:
        raise SystemExit("该存储桶不签发下载链接")
    print(client.temp_link(bucket, args.key))


def _ls(args) -> None:
    for obj in client.list_keys(_bucket(args.service), args.prefix):
        print(f"{obj['Key']}  {obj['Size']} 字节")


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m app.storage.cli", description="对象存储")
    sub = parser.add_subparsers(required=True)
    sub.add_parser("init", help="建桶、设跨域").set_defaults(run=_init)
    sub.add_parser("buckets", help="列出各服务的桶").set_defaults(run=_buckets)
    p = sub.add_parser("put", help="上传文件")
    p.add_argument("service")
    p.add_argument("file")
    p.set_defaults(run=_put)
    p = sub.add_parser("get", help="下载文件")
    p.add_argument("service")
    p.add_argument("key")
    p.add_argument("--out")
    p.set_defaults(run=_get)
    p = sub.add_parser("link", help="临时下载链接")
    p.add_argument("service")
    p.add_argument("key")
    p.set_defaults(run=_link)
    p = sub.add_parser("ls", help="列文件")
    p.add_argument("service")
    p.add_argument("--prefix", default="")
    p.set_defaults(run=_ls)
    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
