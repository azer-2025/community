"""物业业务查询统一按北京时间自然日取左闭右开区间。"""

import re
from datetime import date, timedelta

from fastapi import HTTPException

from ..timeutil import cn_day_start, cn_today

DAY = timedelta(days=1)


def period(q):
    today = cn_today()
    matches = re.findall(r"(?<!\d)(?:(\d{4})[年./-])?(\d{1,2})[月./-](\d{1,2})(?!\d)[日号]?", q)
    if matches:
        try:
            days = [date(int(y or today.year), int(m), int(d)) for y, m, d in matches]
            if len(days) > 2 or days[-1] < days[0] or days[-1] == date.max:
                raise ValueError
            return days[0], days[-1] + DAY
        except ValueError as exc:
            raise HTTPException(400, "请核对日期，示例为 2026年12月23日") from exc
    for words, n in [("前天|前日", 2), ("昨天|昨日", 1), ("今天|今日|当天", 0)]:
        if re.search(words, q):
            start = today - n * DAY
            return start, start + DAY
    recent = re.search(r"近(\d{1,3}|七|三十|三)天", q)
    if recent:
        v = recent[1]
        n = int(v) if v.isdigit() else {"三": 3, "七": 7, "三十": 30}[v]
        if not n:
            raise HTTPException(400, "请填写有效天数")
        return today - (n - 1) * DAY, today + DAY
    if re.search("上周|本周|这周", q):
        start = today - timedelta(days=today.weekday())
        return (start - 7 * DAY, start) if "上周" in q else (start, today + DAY)
    if re.search("上个?月|本月|这个月", q):
        start = today.replace(day=1)
        return (
            ((start - DAY).replace(day=1), start)
            if "上" in re.search("上个?月|本月|这个月", q)[0]
            else (start, today + DAY)
        )
    month = re.search(r"(?:(\d{4})年)?(\d{1,2})月", q)
    if month:
        try:
            start = date(int(month[1] or today.year), int(month[2]), 1)
            return start, (start.replace(day=28) + 4 * DAY).replace(day=1)
        except (ValueError, OverflowError) as exc:
            raise HTTPException(400, "请核对月份") from exc
    return None


def label(span):
    start, end = span
    return str(start) if end - start == DAY else f"{start} 至 {end - DAY}"


def restrict(stmt, column, span):
    return stmt.where(column >= cn_day_start(span[0]), column < cn_day_start(span[1]))
