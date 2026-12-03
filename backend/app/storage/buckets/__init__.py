"""存储桶：一个服务一个桶（A1-48）。

一个服务一个文件 `buckets/<域>.py`，文件名用后端域名（docs/ownership.md 第 4 节），里面写 `BUCKET = Bucket(...)`；
新增服务只加文件，不改这里。桶名 = STORAGE_BUCKET_PREFIX + 域名（下划线换成连字符，S3 桶名不允许下划线），
如 tickets → hys-tickets、security_home → hys-security-home。桶由 `python -m app.storage.cli init` 创建。
"""

import re
from dataclasses import dataclass, replace

from ...autoload import submodules
from ...config import STORAGE_BUCKET_PREFIX
from ..kinds import KINDS

BUCKET_NAME = re.compile(r"^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$")


@dataclass(frozen=True)
class Bucket:
    label: str  # 存什么，给人看
    owner: str  # 服务负责人：A / B
    kinds: tuple[str, ...]  # 允许的类型，见 kinds.KINDS
    max_mb: int  # 单个文件上限
    browser_upload: bool  # 前端能否直传；False 的只由中台自己写（设备抓拍、模型生成结果）
    domain: str = ""  # 由下面的注册表按文件名填
    encrypted_only: bool = False  # 禁止浏览器预签名，只有专用业务可写入密文

    @property
    def name(self) -> str:
        return STORAGE_BUCKET_PREFIX + self.domain.replace("_", "-")

    @property
    def max_bytes(self) -> int:
        return self.max_mb * 1024 * 1024

    def kinds_text(self) -> str:
        return "、".join(KINDS[k].label for k in self.kinds)


def _load() -> dict[str, Bucket]:
    buckets = {}
    for module in submodules(__name__, __path__):
        domain = module.__name__.rsplit(".", 1)[1]
        bucket = replace(module.BUCKET, domain=domain)
        unknown = set(bucket.kinds) - KINDS.keys()
        if (
            unknown
            or bucket.max_mb <= 0
            or not BUCKET_NAME.match(bucket.name)
            or (bucket.encrypted_only and bucket.browser_upload)
        ):
            raise ValueError(f"存储桶 {domain} 写错了：类型 {sorted(unknown)} 不认识，或上限、桶名不合法")
        buckets[domain] = bucket
    return buckets


BUCKETS: dict[str, Bucket] = _load()
