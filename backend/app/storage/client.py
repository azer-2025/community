"""对象存储读写（A1-48、A1-49）。

两个 S3 客户端：`server()` 连 STORAGE_ENDPOINT，中台自己读写；`public()` 用 STORAGE_PUBLIC_URL，
只用来给浏览器签直传表单和临时链接（临时链接把主机名算进签名，必须用浏览器实际访问的地址来签）。
建客户端不连网，只有真正读写时才连。
"""

import functools
import uuid
from contextlib import closing, contextmanager
from dataclasses import dataclass
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .. import config
from ..timeutil import cn_today
from .buckets import Bucket
from .kinds import HEAD_BYTES, KINDS

UPLOAD_EXPIRES = 600  # 直传表单 10 分钟内有效，过期重新申请
LINK_EXPIRES = 600  # 临时下载链接 10 分钟内有效


@functools.cache
def _client(endpoint: str):
    return boto3.client(
        "s3",
        endpoint_url=endpoint,
        region_name=config.STORAGE_REGION,
        aws_access_key_id=config.STORAGE_ACCESS_KEY,
        aws_secret_access_key=config.STORAGE_SECRET_KEY,
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},  # 桶名放路径里，不用为每个桶配子域名
            connect_timeout=5,
            read_timeout=60,
            retries={"mode": "standard", "max_attempts": 3},
        ),
    )


def server():
    return _client(config.STORAGE_ENDPOINT)


def public():
    return _client(config.STORAGE_PUBLIC_URL)


def ensure_buckets(buckets: dict[str, Bucket]) -> list[str]:
    """建还没有的桶；允许直传的桶设好跨域。已有的桶和里面的文件不动。返回新建的桶名。"""
    s3 = server()
    existing = {b["Name"] for b in s3.list_buckets().get("Buckets", [])}
    created = []
    for bucket in buckets.values():
        if bucket.name not in existing:
            s3.create_bucket(Bucket=bucket.name)
            created.append(bucket.name)
        if bucket.browser_upload:
            s3.put_bucket_cors(
                Bucket=bucket.name,
                CORSConfiguration={
                    "CORSRules": [
                        {
                            "AllowedOrigins": config.STORAGE_CORS_ORIGINS,
                            "AllowedMethods": ["POST", "PUT", "GET"],  # PUT：分片上传
                            "AllowedHeaders": ["*"],
                            "MaxAgeSeconds": 3600,
                        }
                    ]
                },
            )
    return created


def new_key(content_type: str) -> str:
    """按北京日期分目录，文件名随机：2026/11/04/<32 位随机>.jpg。不用居民的原文件名，避免重名和泄露信息。"""
    return f"{cn_today():%Y/%m/%d}/{uuid.uuid4().hex}.{KINDS[content_type].ext}"


def presign_upload(bucket: Bucket, key: str, content_type: str, size: int) -> dict:
    """浏览器直传用的表单（S3 POST Object）。存储端会拒绝：换了文件名、换了类型、大小和申请时不一样、过期。"""
    if not bucket.browser_upload:
        raise ValueError("该存储桶不支持前端直传")
    return public().generate_presigned_post(
        Bucket=bucket.name,
        Key=key,
        Fields={"Content-Type": content_type},
        Conditions=[{"Content-Type": content_type}, ["content-length-range", size, size]],
        ExpiresIn=UPLOAD_EXPIRES,
    )


def start_multipart(bucket: Bucket, key: str, content_type: str) -> str:
    """开始分片上传，返回存储端的 UploadId。大文件（会议录音）用：分片可以并行传，断了只重传没传完的片。"""
    return server().create_multipart_upload(Bucket=bucket.name, Key=key, ContentType=content_type)["UploadId"]


def presign_part(bucket: Bucket, key: str, upload_id: str, number: int, expires: int) -> str:
    """一个分片的上传链接，浏览器用 PUT 把这一片的字节传上去。"""
    if not bucket.browser_upload:
        raise ValueError("该存储桶不支持前端直传")
    params = {"Bucket": bucket.name, "Key": key, "UploadId": upload_id, "PartNumber": number}
    return public().generate_presigned_url("upload_part", Params=params, ExpiresIn=expires)


def uploaded_parts(bucket: Bucket, key: str, upload_id: str) -> list[dict]:
    """已经传上来的分片：PartNumber、Size、ETag，按片号排好。"""
    s3, parts, marker = server(), [], 0
    while True:
        resp = s3.list_parts(Bucket=bucket.name, Key=key, UploadId=upload_id, PartNumberMarker=marker)
        parts += resp.get("Parts", [])
        if not resp.get("IsTruncated"):
            return sorted(parts, key=lambda p: p["PartNumber"])
        marker = resp["NextPartNumberMarker"]


def complete_multipart(bucket: Bucket, key: str, upload_id: str, parts: list[dict]) -> None:
    """把分片按片号合成一个文件。"""
    done = [{"PartNumber": p["PartNumber"], "ETag": p["ETag"]} for p in parts]
    server().complete_multipart_upload(Bucket=bucket.name, Key=key, UploadId=upload_id, MultipartUpload={"Parts": done})


def abort_multipart(bucket: Bucket, key: str, upload_id: str) -> None:
    """放弃分片上传，存储端删掉已传的分片。"""
    server().abort_multipart_upload(Bucket=bucket.name, Key=key, UploadId=upload_id)


@dataclass(frozen=True)
class Stored:
    size: int
    content_type: str
    head: bytes  # 文件开头 HEAD_BYTES 字节，用来认真实类型


def inspect(bucket: Bucket, key: str) -> Stored | None:
    """读存储里这个文件的大小、类型和文件头；文件不存在返回 None。"""
    s3 = server()
    try:
        meta = s3.head_object(Bucket=bucket.name, Key=key)
    except ClientError as e:
        if e.response["Error"]["Code"] in ("404", "NoSuchKey", "NotFound"):
            return None
        raise
    head = s3.get_object(Bucket=bucket.name, Key=key, Range=f"bytes=0-{HEAD_BYTES - 1}")["Body"].read()
    return Stored(meta["ContentLength"], meta.get("ContentType", ""), head)


def delete(bucket: Bucket, key: str) -> None:
    server().delete_object(Bucket=bucket.name, Key=key)


def put_file(bucket: Bucket, key: str, path: Path, content_type: str) -> None:
    """中台自己写文件（设备抓拍、模型生成结果、命令行上传）。"""
    with path.open("rb") as f:
        server().put_object(Bucket=bucket.name, Key=key, Body=f, ContentType=content_type)


def put_bytes(bucket: Bucket, key: str, data: bytes, content_type: str) -> None:
    """中台自己生成的小文件（如相册缩略图）直接写进去。"""
    server().put_object(Bucket=bucket.name, Key=key, Body=data, ContentType=content_type)


def read(bucket: Bucket, key: str) -> bytes:
    return server().get_object(Bucket=bucket.name, Key=key)["Body"].read()


@contextmanager
def open_object(bucket: Bucket, key: str):
    result = server().get_object(Bucket=bucket.name, Key=key)
    with closing(result["Body"]) as body:
        yield body, result["ContentLength"]


def download(bucket: Bucket, key: str, path: Path) -> None:
    """大文件（会议录音）下载到本地文件，不整个读进内存。"""
    server().download_file(bucket.name, key, str(path))


def temp_link(bucket: Bucket, key: str, expires: int = LINK_EXPIRES) -> str:
    """临时下载链接：桶是私有的，不带签名访问一律 403；过期后链接失效。"""
    if bucket.encrypted_only:
        raise ValueError("该存储桶不签发下载链接")
    return public().generate_presigned_url("get_object", Params={"Bucket": bucket.name, "Key": key}, ExpiresIn=expires)


def list_keys(bucket: Bucket, prefix: str = "", limit: int = 100) -> list[dict]:
    resp = server().list_objects_v2(Bucket=bucket.name, Prefix=prefix, MaxKeys=limit)
    return resp.get("Contents", [])
