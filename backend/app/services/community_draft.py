"""一句话生成草稿（D-259）：把「我家有个电钻，八成新，50 块」变成表单字段。

**只填表，不写库**——居民看一眼、改一改，自己点发布。
模型可用就走模型；没配 key、超时或输出不是 JSON，就退回规则解析（本地永远能用）。
"""

import json
import logging
import re
from datetime import datetime, time, timedelta

from ..config import DEEPSEEK_API_KEY, DEV_MODE
from ..timeutil import cn_today
from . import community_reports

log = logging.getLogger(__name__)

# 规则兜底用的关键词表（模型不可用时靠它，也能兜住模型乱答）
CATEGORY_WORDS = {
    "tool": ("电钻", "扳手", "锤", "螺丝", "工具", "梯子", "锯"),
    "baby": ("婴儿", "宝宝", "推车", "奶瓶", "童车", "尿布"),
    "appliance": ("电视", "冰箱", "空调", "洗衣机", "电扇", "风扇", "微波炉", "灯"),
    "book": ("书", "绘本", "教材", "小说", "课本"),
    "outdoor": ("帐篷", "露营", "登山", "烧烤", "野餐", "折叠椅"),
}
WEEKDAYS = {"一": 0, "二": 1, "三": 2, "四": 3, "五": 4, "六": 5, "日": 6, "天": 6}

PROMPT = """把居民的一句话整理成社区表单，只输出 JSON，不要解释。
闲置（item）：{"title": "...", "category": "tool|baby|appliance|book|outdoor|other", "description": "...", "price_fen": 整数分}
活动（activity）：{"title": "...", "place": "...", "body": "...", "start": "YYYY-MM-DDTHH:MM", "capacity": 整数}
缺的信息留空（价格不知道填 0，名额不知道填 0）。价格只认带「元/块」的数字，别把「30 本」当价格。今天是 {today}。
居民原话：{text}"""


def _price_fen(text: str) -> int:
    """先找「100 块/元」这种明确标价的；没有再看裸数字，但要跳过「30 本」这类数量。"""
    if any(w in text for w in ("免费", "白送", "送人", "不要钱")):
        return 0
    m = re.search(r"(\d+(?:\.\d+)?)\s*(?:块|块钱|元|rmb)", text, re.I)
    if m is None:
        m = re.search(r"(?<![\d.])(\d+(?:\.\d+)?)(?![\d.]*\s*(?:本|个|张|件|份|台|套|双|把))", text)
    if m is None:
        return 0
    try:
        return int(float(m.group(1)) * 100)
    except ValueError:
        return 0


def _category(text: str) -> str:
    for key, words in CATEGORY_WORDS.items():
        if any(w in text for w in words):
            return key
    return "other"


def _title(text: str, limit: int = 30) -> str:
    """取第一小句当标题，去掉价格那一段。"""
    head = re.split(r"[，,。；;]", text.strip())[0]
    head = re.sub(r"\d+(?:\.\d+)?\s*(?:块|元|块钱)", "", head)
    head = head.replace("我家有个", "").replace("我家有", "").strip(" ，,。")
    return head[:limit] or "闲置转让"


def rule_item(text: str) -> dict:
    return {
        "title": _title(text),
        "category": _category(text),
        "description": text.strip()[:200],
        "price_fen": _price_fen(text),
    }


def _day(text: str) -> datetime:
    today = cn_today()
    for word, idx in WEEKDAYS.items():
        if f"周{word}" in text or f"星期{word}" in text:
            delta = (idx - today.weekday()) % 7
            return today + timedelta(days=delta or 7)
    if "明天" in text:
        return today + timedelta(days=1)
    if "后天" in text:
        return today + timedelta(days=2)
    return today + timedelta(days=1)


def _clock(text: str) -> tuple[int, int]:
    if "下午" in text or "晚上" in text:
        base = 14 if "下午" in text else 19
    elif "上午" in text:
        base = 9
    else:
        base = 10
    m = re.search(r"(\d{1,2})[:：点](\d{1,2})?", text)
    if m:
        hour = int(m.group(1))
        minute = int(m.group(2) or 0)
        if ("下午" in text or "晚上" in text) and hour < 12:
            hour += 12
        return hour, minute
    return base, 0


def _capacity(text: str) -> int:
    """只认「30 个名额」「限 20 人」这种，别把「3 点」当名额。"""
    m = re.search(r"(\d{1,3})\s*(?:个\s*)?(?:名额|人参加|人|位)", text)
    return int(m.group(1)) if m else 0


def _place(text: str) -> str:
    """先认常见场地；再看「在 XXX」，遇到动词就截断。"""
    for word in ("活动室", "中庭", "广场", "会所", "篮球场", "门口", "架空层"):
        if word in text:
            return word
    m = re.search(r"在\s*([^\s，,。办举搞开]{2,20})", text)
    return m.group(1) if m else ""


def rule_activity(text: str) -> dict:
    day = _day(text)
    hour, minute = _clock(text)
    start = datetime.combine(day, time(hour=hour, minute=minute))
    return {
        "title": _title(text),
        "place": _place(text),
        "body": text.strip()[:200],
        "start": start.isoformat(timespec="minutes"),
        "capacity": _capacity(text),
    }


def _unsure(kind: str, fields: dict, text: str) -> bool:
    """规则拿不准才叫模型：白跑一遍模型每句多 1～2 秒、还要花钱。"""
    if kind == "item":
        # 没写价、也没说免费，但话里有数字——可能是「30 本」这种数量，交模型判断
        return fields.get("price_fen") == 0 and not any(w in text for w in ("免费", "白送", "送人", "不要钱"))
    # 活动：地点没认出来（时间必填，地点空着不完整）
    return not fields.get("place")


async def parse(http, kind: str, text: str) -> dict:
    """规则优先；规则拿不准再问模型；模型失败就用规则。返回 {source, fields, note}。"""
    community_reports.check_text(text)
    fallback = rule_item(text) if kind == "item" else rule_activity(text)
    if DEEPSEEK_API_KEY:
        try:
            from ..agent import llm

            raw = await llm.complete(
                http,
                [
                    {"role": "system", "content": "你是社区表单助手，只输出 JSON。"},
                    {
                        "role": "user",
                        "content": PROMPT.replace("{today}", cn_today().isoformat()).replace("{text}", text),
                    },
                ],
                [],
            )
            body = raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False)
            match = re.search(r"\{.*\}", body, re.S)
            if match:
                fields = json.loads(match.group(0))
                merged = {**fallback, **{k: v for k, v in fields.items() if v not in (None, "")}}
                return {"source": "ai", "fields": merged, "note": "AI 填好了，你确认一下"}
        except Exception as exc:  # noqa: BLE001 - 模型挂了不影响填表
            log.warning("草稿模型失败，用规则：%s", exc)
            if DEV_MODE:
                fallback = {**fallback}
                return {"source": "rule", "fields": fallback, "note": f"模型没响应：{type(exc).__name__}: {exc}"}
    return {"source": "rule", "fields": fallback, "note": "按你说的时间/价格先填了，你确认一下"}


POLISH_PROMPT = """你是社区二手平台的文案助手。把居民写的标题和描述改得清楚、真实、有生活气，只输出 JSON，不要解释。
要求：
1) 标题 8～20 字，说清是什么、几成新、能否自提；不要夸张词（如「全网最低」）。
2) 描述 40～120 字，按「成色 → 规格/来源 → 使用情况 → 交易方式」写，语气像邻居说话。
3) 不要编造原话里没有的信息（品牌、型号、购买时间）。
4) 保留原文里的价格、数量、时间等事实。
输出格式：{"title": "...", "description": "..."}
商品或活动：{kind}
原标题：{title}
原描述：{description}
居民补充：{text}"""


async def polish(http, kind: str, title: str, description: str, text: str = "") -> dict:
    """把标题/描述润色成更自然的邻里口吻（D-302）；模型不可用时原样返回。"""
    base = {"title": title.strip()[:40], "description": description.strip()[:400]}
    if not DEEPSEEK_API_KEY:
        return {"source": "rule", "fields": base, "note": "本机没配模型，先按你写的来"}
    try:
        from ..agent import llm

        raw = await llm.complete(
            http,
            [
                {"role": "system", "content": "你是社区二手平台的文案助手，只输出 JSON。"},
                {
                    "role": "user",
                    "content": POLISH_PROMPT.replace("{kind}", kind)
                    .replace("{title}", title)
                    .replace("{description}", description)
                    .replace("{text}", text or "无"),
                },
            ],
            [],
        )
        body = raw if isinstance(raw, str) else json.dumps(raw, ensure_ascii=False)
        match = re.search(r"\{.*\}", body, re.S)
        if match:
            fields = json.loads(match.group(0))
            out = {
                "title": str(fields.get("title") or base["title"])[:40],
                "description": str(fields.get("description") or base["description"])[:400],
            }
            return {"source": "ai", "fields": out, "note": "已按邻居口吻润色，可再改"}
    except Exception as exc:  # noqa: BLE001 - 模型挂了不影响填写
        log.warning("润色失败，用原文：%s", exc)
        if DEV_MODE:
            return {"source": "rule", "fields": base, "note": f"模型没响应：{type(exc).__name__}: {exc}"}
    return {"source": "rule", "fields": base, "note": "模型没响应，先按你写的来"}
