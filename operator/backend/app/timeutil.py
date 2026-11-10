"""时间：库里存不带时区的 UTC；「今天」、按天统计按北京时间。"""

from datetime import UTC, date, datetime, timedelta, timezone

CN = timedelta(hours=8)
CN_TZ = timezone(CN)


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def iso(t: datetime | None) -> str | None:
    return t.isoformat() + "Z" if t else None


def cn_today() -> date:
    return (utcnow() + CN).date()


def cn_date(t: datetime) -> date:
    return (t + CN).date()


def cn_at(y: int, m: int, d: int, hour: int = 0) -> datetime:
    """北京时间某天某点对应的 UTC 时间（不带时区）"""
    return datetime(y, m, d, hour, tzinfo=CN_TZ).astimezone(UTC).replace(tzinfo=None)


def cn_day_start(d: date) -> datetime:
    """北京时间某天 0 点对应的 UTC 时间"""
    return cn_at(d.year, d.month, d.day)
