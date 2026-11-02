from datetime import datetime, timezone


def utcnow() -> datetime:
    """数据库统一存不带时区的 UTC 时间，接口输出时补 Z。"""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def iso(value: datetime | None) -> str | None:
    return value.isoformat(timespec="seconds") + "Z" if value else None
