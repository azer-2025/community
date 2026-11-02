from datetime import UTC, date, datetime, time, timedelta, timezone

# 业务日期（今天、按天统计）一律按北京时间算；服务器时区不影响结果。
CN = timezone(timedelta(hours=8))


def utcnow() -> datetime:
    """数据库统一存不带时区的 UTC 时间，接口输出时补 Z。"""
    return datetime.now(UTC).replace(tzinfo=None)


def iso(value: datetime | None) -> str | None:
    return value.isoformat(timespec="seconds") + "Z" if value else None


def cn_today() -> date:
    """北京时间的今天。"""
    return datetime.now(CN).date()


def cn_date(value: datetime) -> date:
    """库里的 UTC 时间 → 北京日期。"""
    return value.replace(tzinfo=UTC).astimezone(CN).date()


def cn_day_start(day: date) -> datetime:
    """北京日期的 0 点 → 库里用的不带时区 UTC 时间，用于按天查询。"""
    return datetime.combine(day, time.min, CN).astimezone(UTC).replace(tzinfo=None)
