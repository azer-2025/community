from datetime import UTC, date, datetime, time, timedelta, timezone

# 业务日期（今天、按天统计）一律按北京时间算；服务器时区不影响结果。
CN = timezone(timedelta(hours=8))


def utcnow() -> datetime:
    """数据库统一存不带时区的 UTC 时间，接口输出时补 Z。"""
    return datetime.now(UTC).replace(tzinfo=None)


def iso(value: datetime | None) -> str | None:
    return value.isoformat(timespec="seconds") + "Z" if value else None


def cn_iso(value: datetime | None) -> str | None:
    """库里的 UTC 时间 → 带 +08:00 的北京时间。给智能体的接口用它：模型会把 Z 结尾的 UTC 时间直接当北京时间念给居民。"""
    return value.replace(tzinfo=UTC).astimezone(CN).isoformat(timespec="seconds") if value else None


def cn_today(now: datetime | None = None) -> date:
    """北京时间的今天，可复用同一请求采样的 UTC 时间。"""
    return datetime.now(CN).date() if now is None else cn_date(now)


def cn_date(value: datetime) -> date:
    """库里的 UTC 时间 → 北京日期。"""
    return value.replace(tzinfo=UTC).astimezone(CN).date()


def cn_day_start(day: date) -> datetime:
    """北京日期的 0 点 → 库里用的不带时区 UTC 时间，用于按天查询。"""
    return datetime.combine(day, time.min, CN).astimezone(UTC).replace(tzinfo=None)
