"""营销内容（B）：违禁词检查（B2-59）、按渠道生成文案（B2-58）；确认、发布、导出、复制（B3-57、B3-59）、
小红书笔记和抖音脚本拆格式（B4-53、B3-58）、AI 配图（B4-52）、社区推送和每户每周上限（B4-54、B4-55）、
居民端周边好店展示和浏览点击统计（B5-52、B5-53）、内容抽查（B5-54）。规则见 docs/rules/marketing.md。

文案由「营销文案」智能体（agents/marketing-copy/）写：店名、地址、商品和价格从商户资料和商品表取，商户这次填的「这次推」
「卖点」照原话给，拼成一条用户消息，一次并发要 3 稿。模型写完、商户改完都用 check() 再查一遍违禁词。
"""

import asyncio
import io
import json
import logging
import re
from dataclasses import dataclass, field
from datetime import date, timedelta

import httpx
from fastapi import HTTPException
from PIL import Image, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session

from .. import config
from ..agent.definition import load_agent
from ..agent.llm import complete
from ..ai import client as ai_client
from ..ai import image as ai_image
from ..ai import label, vision
from ..models.houses import Resident
from ..models.marketing import MarketingContent, MarketingEvent, MarketingOptin, MarketingPush
from ..models.merchant import Merchant, MerchantStore, MerchantUser
from ..models.shop import ShopProduct
from ..models.storage import UPLOAD_DONE, StoredFile
from ..rules.ai_label import TEXT_FOOTER
from ..rules.marketing import (
    ACTIONS,
    ALLOWED,
    BANNED,
    CHANNELS,
    CLAIMS,
    DRAFTS_PER_RUN,
    EVENTS,
    EXPORT_FROM,
    FIX_ROUNDS,
    IMAGE_ATTEMPTS,
    IMAGE_MODE_DEFAULT,
    IMAGE_MODES,
    IMAGE_VERIFY,
    IMAGES_MAX,
    INTENTS,
    MASK,
    PATTERNS,
    PLACEHOLDER,
    PUSH_PER_WEEK,
    REQUIRED,
    SENSITIVE,
    SHOW_FROM,
    STATUS,
    XHS_BODY,
    XHS_BODY_SHORT,
    XHS_PARA_MAX_CHARS,
    XHS_PARA_MIN,
    XHS_RISK,
    XHS_SENTENCES,
    XHS_SOURCE_MIN,
    XHS_TAGS,
    XHS_TITLE_MAX,
)
from ..rules.merchant import STATUS as MERCHANT_STATUS
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_day_start, cn_today, utcnow
from . import shop_notify

BUCKET = BUCKETS["marketing"]
logger = logging.getLogger(__name__)

AGENT = "marketing-copy"
HINT = "提示："  # 稿子最后一行「提示：」是写给商户看的，不是稿子（prompt.md「输出」）


def check(text: str) -> list[dict]:
    """违禁词：[{word, start, end, category}]，按位置排；同一位置长短两个词都命中时只标长的。"""
    allowed = [(m.start(), m.end()) for w in ALLOWED for m in re.finditer(re.escape(w), text)]
    hits = sorted(
        (m.start(), -len(word), word, category)
        for category, words in BANNED.items()
        for word in words
        for m in re.finditer(re.escape(word), text)
        if not any(a <= m.start() and m.end() <= b for a, b in allowed)
    )
    # 模式类（D-240）：词表只能覆盖想到的词，换个说法就漏（实测 8 条没见过的违规 0 命中）。
    # 这里按「说法」而不是「词」拦：指定供应、国际金奖、行业领先、转发…送、无添加、测血压。
    hits += [
        (m.start(), -len(m.group(0)), m.group(0), category)
        for category, patterns in PATTERNS.items()
        for pattern in patterns
        for m in re.finditer(pattern, text)
        if not any(a <= m.start() and m.end() <= b for a, b in allowed)
    ]
    hits.sort()
    flags: list[dict] = []
    for start, neg_len, word, category in hits:
        if flags and start < flags[-1]["end"]:
            continue
        flags.append({"word": word, "start": start, "end": start - neg_len, "category": category})
    return flags


@dataclass
class Brief:
    """商户这次填的要求。"""

    channel: str
    tone: str = "亲切"
    promo: str = ""  # 这次推：新品、活动、到货，价格和时间
    points: str = ""  # 卖点
    product_ids: list[int] = field(default_factory=list)


def _yuan(fen: int) -> str:
    return f"{fen / 100:g} 元"


def message(
    merchant: Merchant,
    stores: list[MerchantStore],
    products: list[ShopProduct],
    brief: Brief,
    *,
    allow: set[str] | None = None,
    screen: dict | None = None,
) -> str:
    """拼给模型的用户消息，格式和评测集（agents/evals/marketing-copy.toml）一样。没有的项不写，模型会写〔待补：…〕。

    D-242：商户填的「这次推」「卖点」先脱敏再拼（手机号、证件号不进模型），并把「正文里绝对不能出现」的词做成硬约束。
    模型看不到敏感信息，就写不出来；看到负面清单，就不会照着抄。
    """
    screen = screen if screen is not None else scan_brief(brief.promo, brief.points, allow=allow)
    parts = [
        f"渠道：{CHANNELS[brief.channel]}",
        f"风格：{brief.tone}",
        f"店名：{stores[0].name if len(stores) == 1 else merchant.name}",
        f"经营类别：{merchant.category}",
    ]
    if products:
        parts.append("商品：" + "、".join(p.name + (f" {_yuan(p.price_fen)}" if p.price_fen else "") for p in products))
    if screen["promo"]:
        parts.append(f"这次推：{screen['promo']}")
    if screen["points"]:
        parts.append(f"卖点：{screen['points']}")
    if addresses := [s.address for s in stores if s.address]:
        parts.append("地址：" + "；".join(addresses))
    if hours := {s.hours for s in stores if s.hours}:
        parts.append("营业时间：" + "、".join(sorted(hours)))

    must = [
        "只写稿子，不要开场白",
        "商户没给的做法、销量、年限、口碑、限量、催促、功效一律不写；缺什么就用〔待补：…〕占位",
        "不要把手机号、证件号、卡号、微信号、邮箱写进稿子",
    ]
    if screen["banned"]:
        must.insert(0, f"正文里绝对不能出现这些词：{'、'.join(screen['banned'])}")
    if screen["intents"]:
        must.append(
            f"商户要求里有违规写法（{'、'.join(screen['intents'])}）：正文按合规的写法写，只在最后一行「提示：」里说明为什么不能那么写"
        )
    return "。".join(parts) + "。\n\n必须做到：" + "；".join(f"{i}. {m}" for i, m in enumerate(must, 1)) + "。"


# ---------- 小红书笔记（B4-53）、抖音脚本（B3-58）的格式 ----------

TITLE = re.compile(r"^(?:标题)\s*[：:]\s*")
BODY_HEAD = re.compile(r"^(?:正文)\s*[：:]\s*")
TAG_HEAD = re.compile(r"^(?:标签|话题)\s*[：:]\s*")
TAG = re.compile(r"#([^\s#]+)")
# 「1｜3 秒｜画面｜台词」：竖线可以是全角或半角，时长可以写「3」「3秒」「3s」
SHOT = re.compile(r"^\s*(?:镜头)?\s*(\d+)\s*[｜|]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*[｜|]\s*(.+?)\s*[｜|]\s*(.+?)\s*$")
MUSIC = re.compile(r"^\s*建议配乐\s*[：:]\s*(.+)$")


def parse_xhs(text: str) -> tuple[str, str, list[str]]:
    """小红书笔记 → (标题, 正文, 标签)。标题是第一行（去掉「标题：」）；最后一行全是 #话题 的是标签。"""
    lines = [ln.rstrip() for ln in text.strip().splitlines()]
    while lines and not lines[-1].strip():
        lines.pop()
    tags: list[str] = []
    if lines and (
        TAG_HEAD.match(lines[-1])
        or (
            TAG.search(lines[-1])
            # 末尾多打一个「#」也当标签行：模型常这么写，别因此把整条标签丢掉（D-239）
            and not TAG.sub("", TAG_HEAD.sub("", lines[-1])).replace("#", "").strip()
        )
    ):
        tags = TAG.findall(lines.pop())
    title = ""
    if lines:
        first = lines[0].strip()
        if TITLE.match(first) or (len(lines) > 1 and len(first) <= 30 and not first.endswith(("。", "！", "？"))):
            title = TITLE.sub("", first).strip()
            lines = lines[1:]
    body = "\n".join(BODY_HEAD.sub("", ln) if i == 0 else ln for i, ln in enumerate(lines)).strip()
    return title, body, tags


def parse_video(text: str) -> tuple[list[dict], str]:
    """抖音脚本 → (镜头 [{no, seconds, scene, line}], 建议配乐)。认不出镜头行的返回空列表，页面照原文显示。"""
    shots, music = [], ""
    for ln in text.splitlines():
        if m := SHOT.match(ln):
            if m[3] in ("画面",):  # 表头那一行「序号｜时长｜画面｜台词」
                continue
            shots.append({"no": int(m[1]), "seconds": float(m[2]), "scene": m[3], "line": m[4]})
        elif m := MUSIC.match(ln):
            music = m[1].strip()
    return shots, music


def shape(channel: str, body: str) -> dict:
    """按渠道拆出来的格式：小红书的标题、标签，抖音的镜头和配乐。正文 body 照原文存，商户改的是原文。"""
    if channel == "xhs":
        title, _, tags = parse_xhs(body)
        return {"title": title[:60], "tags": tags, "shots": []}
    if channel == "douyin":
        shots, music = parse_video(body)
        return {"title": "", "tags": [], "shots": shots, "music": music}
    return {"title": "", "tags": [], "shots": []}


def apply_shape(c: MarketingContent) -> None:
    got = shape(c.channel, c.body)
    c.title, c.tags, c.shots = got["title"], got["tags"], got["shots"]


# ---------- 小红书格式硬指标（D-239） ----------


def source_count(brief: Brief, products: list[ShopProduct], stores: list[MerchantStore]) -> int:
    """商户给了几条素材：价格、时间、卖点各算一条（不算地址，地址只影响一句话，不影响篇幅）。

    少于 XHS_SOURCE_MIN 就算「素材不足」，用短稿档并留〔待补〕。
    """
    text = f"{brief.promo} {brief.points}"
    n = 0
    if any(p.price_fen for p in products) or PRICE.search(text):
        n += 1
    if any(h in text for h in WHEN_HINTS) or re.search(r"\d", text):
        n += 1
    if brief.points.strip():
        n += 1
    return n


def paras_range(n: int) -> tuple[int, int]:
    """按字数算合理的段数范围（D-244）。

    下限：≥200 字至少 3 段，≥120 字至少 2 段，更短只有 1 段也行；
    上限：每段至少 XHS_PARA_MAX_CHARS 字，且不少于 6 段（短稿允许分得碎一点）。
    """
    lo = 1
    for floor, need in XHS_PARA_MIN:
        if n >= floor:
            lo = need
            break
    return lo, max(6, round(n / XHS_PARA_MAX_CHARS))


def xhs_check(body: str, *, sparse: bool = False) -> list[str]:
    """小红书那几条**能被代码判定**的格式要求（D-239）。

    实测 79.2% 的失败里大部分是格式（标题、话题数、第一人称、分段），不是写得不好；
    交给模型自觉数数不可靠，这里直接算，算不过就走修稿那一轮。

    **字数不在这里**（D-241）：它不是合规要求，怪稿子不合格只多花钱，改由 `xhs_length_hint` 提示。
    """
    title, text, tags = parse_xhs(body)
    out: list[str] = []
    if not 1 <= len(title) <= XHS_TITLE_MAX:
        out.append(f"标题要 1～{XHS_TITLE_MAX} 字（现在 {len(title)} 字），单独一行用「标题：」开头")
    if not any(k in text for k in ("我们店", "我")):
        out.append("正文第一句用「我们店」开头，不要冒充顾客写探店")
    # 分段和句数（D-240、D-244）：一段到底、一句顶三段，也都算不合格；
    # 段数上下限按字数算，不再固定 3～5 段（170 字分 6 段是正常的）
    paras = [p for p in re.split(r"\n+", text) if p.strip()]
    lo_p, hi_p = paras_range(len(re.sub(r"\s", "", text)))
    if not lo_p <= len(paras) <= hi_p:
        out.append(f"正文要分 {lo_p}～{hi_p} 段（现在 {len(paras)} 段），每段 1～3 句")
    long_paras = [
        i + 1
        for i, p in enumerate(paras)
        if len([s for s in re.split(r"[。！？!?；;]", p) if s.strip()]) > XHS_SENTENCES[1]
    ]
    if long_paras:
        out.append(f"第 {'、'.join(map(str, long_paras))} 段超过 {XHS_SENTENCES[1]} 句，拆成两段")
    if not XHS_TAGS[0] <= len(tags) <= XHS_TAGS[1]:
        out.append(f"最后一行要有 {XHS_TAGS[0]}～{XHS_TAGS[1]} 个 # 话题（现在 {len(tags)} 个）")
    if sparse and PLACEHOLDER not in body:
        out.append("素材不够，正文里要留一个〔待补：…〕，不要为了凑字数加形容词")
    # 实测模型会用「价格还没定」代替占位（MK-018）：口语搪塞不算占位，商户还是不知道该填什么
    if PLACEHOLDER not in body and re.search(r"还没定|待定|未定|没想好|不确定", body):
        out.append("缺的信息要写成〔待补：缺什么〕，不要用「还没定」这类话代替")
    risk = [w for w in XHS_RISK if w in body]
    if risk:
        out.append(f"这些是平台限流词，正文里不能出现：{'、'.join(risk)}")
    return out


def xhs_length_hint(body: str, *, sparse: bool = False) -> str:
    """字数只做提示，不算不合格（D-241）。

    实测模型总贴着下限写（198、199 字），为差两三个字再修一稿既多花钱又修不好；
    而字数不是合规要求，是平台习惯。所以改成「还能补充：…」交给商户自己决定。
    """
    text = parse_xhs(body)[1]
    n = len(re.sub(r"\s", "", text))
    lo, hi = XHS_BODY_SHORT if sparse else XHS_BODY
    if lo <= n <= hi:
        return ""
    more = "；".join(needs_of(body))
    tail = f"，可以补：{more}" if more else "，可以补做法、用料、分量、营业时间这类真实细节"
    return f"正文现在 {n} 字（{lo}～{hi} 字更好）{tail}"


def ensure_tags(body: str, merchant: Merchant, stores: list[MerchantStore]) -> str:
    """话题数不再让模型数：过滤空的、去重，少了用店名/品类/地名补齐，多了截到上限（D-239）。"""
    _, _, tags = parse_xhs(body)
    cleaned = [t.strip() for t in dict.fromkeys(tags) if t.strip()]
    seeds = [stores[0].name if len(stores) == 1 else merchant.name, merchant.category, "武汉", "汉阳"]
    for seed in seeds:
        if len(cleaned) >= XHS_TAGS[0]:
            break
        if seed and seed not in cleaned:
            cleaned.append(seed)
    cleaned = cleaned[: XHS_TAGS[1]]
    if not cleaned:
        return body
    lines = [ln for ln in body.splitlines() if not ln.strip().startswith("#")]
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join([*lines, "#" + " #".join(cleaned)]).strip()


def draft(text: str, channel: str = "moments") -> dict:
    """模型的一稿 → 稿子正文、给商户的提示、违禁词、按渠道拆出来的格式。"""
    # 「提示：」是写给商户的话，不是稿子：照提示词放在最后一行，模型有时放到中间（抖音脚本的镜头前面），一律拿出来
    lines = text.strip().splitlines()
    hints = [ln.strip().removeprefix(HINT).strip() for ln in lines if ln.strip().startswith(HINT)]
    body = "\n".join(ln for ln in lines if not ln.strip().startswith(HINT)).strip()
    return {"body": body, "hint": "；".join(hints), "flagged": check(body), **shape(channel, body)}


# ---------- 输入脱敏与拦截（D-242） ----------


def mask_sensitive(text: str, *, allow: set[str] | None = None) -> tuple[str, list[dict]]:
    """把手机号、证件号、卡号、微信号、邮箱打码，返回 (打码后的文本, 命中了什么)。

    `allow` 里放本店门店电话：那是要对外公布的经营信息，不脱敏。顺序是先证件号再卡号，
    否则 18 位身份证会被当成 16～19 位的银行卡先吃掉。
    """
    allow = allow or set()
    found: list[dict] = []
    out = text
    # 顺序有讲究：先长号后短号；住址最后（它的正则以「栋/单元/室」定位，不会吃掉前面几种）
    for kind in ("idcard", "bank", "phone", "wechat", "email", "address"):

        def repl(m: re.Match, kind: str = kind) -> str:
            value = m.group(0)
            if kind == "phone" and value in allow:
                return value
            found.append({"kind": kind, "text": value})
            return MASK[kind]

        out = re.sub(SENSITIVE[kind], repl, out)
    return out, found


def scan_brief(promo: str, points: str, *, allow: set[str] | None = None) -> dict:
    """商户填的「这次推」「卖点」过一遍安检：脱敏后的文本、命中的违禁词、违规意图、被脱敏的敏感信息。"""
    masked_promo, f1 = mask_sensitive(promo, allow=allow)
    masked_points, f2 = mask_sensitive(points, allow=allow)
    raw = f"{promo}\n{points}"
    banned = list(dict.fromkeys(f["word"] for f in check(raw)))
    intents = [name for name, words in INTENTS.items() if any(w in raw for w in words)]
    return {
        "promo": masked_promo,
        "points": masked_points,
        "banned": banned,
        "intents": intents,
        "sensitive": [{"kind": f["kind"]} for f in f1 + f2],
    }


# 时间/活动期大概长什么样：命中一个就不算「缺时间」
WHEN_HINTS = ("点", "月", "日", "号", "周", "周末", "每天", "上午", "下午", "活动", "期间", "前", "起")


def missing_fields(brief: Brief, products: list[ShopProduct], stores: list[MerchantStore]) -> list[str]:
    """生成前看商户给全了没有：价格、时间或活动期、门店地址。缺的返回给页面提示「请继续填写」。"""
    text = f"{brief.promo} {brief.points}"
    out = []
    if not any(p.price_fen for p in products) and not PRICE.search(text):
        out.append(REQUIRED["price"])
    if not PRICE.search(text) and not any(h in text for h in WHEN_HINTS):
        out.append(REQUIRED["when"])
    if not any(s.address for s in stores):
        out.append(REQUIRED["where"])
    return out


PLACEHOLDER_FULL = re.compile(r"〔待补[:：]\s*([^〕]*)〕")


def needs_of(body: str) -> list[str]:
    """稿子里还有哪些〔待补：…〕，抽出来给页面当「请继续填写」。"""
    return [m.strip() for m in PLACEHOLDER_FULL.findall(body) if m.strip()]


def claims_check(text: str, given: str) -> list[str]:
    """编造嫌疑：商户没说过的催促、限量、年限、口碑、资历说法。这些不是违禁词，但确实是他没给的信息。"""
    out = []
    for words in CLAIMS.values():
        out += [f"「{w}」商户没说过" for w in words if w in text and w not in given]
    return out


async def generate(
    http: httpx.AsyncClient, user_message: str, n: int = DRAFTS_PER_RUN, channel: str = "moments"
) -> list[dict]:
    """并发要 n 稿。模型接口出错直接抛出（httpx.HTTPError、没配密钥时 RuntimeError），由接口转成给商户看的话。"""
    messages = [{"role": "system", "content": load_agent(AGENT).prompt}, {"role": "user", "content": user_message}]
    replies = await asyncio.gather(*(complete(http, messages, []) for _ in range(n)))
    return [draft(r["content"] or "", channel) for r in replies]


FIX = (
    "上面这稿有问题：{problems}。只改这几处，其他一字不改；不要为了顺口加形容词，也不要新增任何信息。"
    "仍然按原来的格式输出正文，需要提醒我的写在最后一行「提示：」。"
)


async def fix_draft(
    http: httpx.AsyncClient, user_message: str, d: dict, problems: list[str], channel: str
) -> dict | None:
    """让模型只改有问题的地方再交一稿。改不动就返回 None，由调用方保留原稿（页面上标红，不静默放过）。"""
    said = d["body"] + (f"\n{HINT}{d['hint']}" if d["hint"] else "")
    messages = [
        {"role": "system", "content": load_agent(AGENT).prompt},
        {"role": "user", "content": user_message},
        {"role": "assistant", "content": said},
        {"role": "user", "content": FIX.format(problems="；".join(problems))},
    ]
    try:
        reply = await complete(http, messages, [])
    except (httpx.HTTPError, RuntimeError) as e:  # 没配密钥、上游报错、超时：修不了就保留原稿
        logger.warning("营销文案自查修稿失败，保留原稿：%s", type(e).__name__)
        return None
    return draft(reply["content"] or "", channel)


def problems_of(
    d: dict,
    merchant: Merchant,
    stores: list[MerchantStore],
    products: list[ShopProduct],
    brief: Brief,
    *,
    sparse: bool = False,
) -> list[str]:
    """一稿里**必须修**的问题：正文里的违禁词 + 编出来的价格/电话 + 小红书的格式硬指标。

    只放硬问题。催促、限量、年限、口碑这类主观说法不进这里（那是 `claims_check` 的提示，不为了它多花一次模型调用）。
    """
    given = {"promo": brief.promo, "points": brief.points}
    out = [f"「{f['word']}」是违禁词，正文里不能出现" for f in d["flagged"]]
    out += fact_check(d["body"], merchant, stores, products, given)
    if brief.channel == "xhs":
        out += xhs_check(d["body"], sparse=sparse)
    return out


@dataclass
class Draft:
    """存下来的一稿 + 要给商户看的话：提示、还要填什么、哪句可能是编的。"""

    content: MarketingContent
    hint: str
    needs: list[str]
    warnings: list[str]


async def create_drafts(
    db: Session,
    http: httpx.AsyncClient,
    user: MerchantUser,
    stores: list[MerchantStore],
    products: list[ShopProduct],
    brief: Brief,
    store_id: int | None,
    n: int = DRAFTS_PER_RUN,
) -> list[Draft]:
    """按要求写 n 稿存成草稿（不 commit）。「AI 营销」页一次 3 稿，AI 店长一次 1 稿（D-217）。

    D-242：生成前先脱敏并把违禁词做成硬约束；生成后自查一遍（违禁词、编出来的价格电话、编出来的限量年限口碑），
    有问题就让模型只改那几处再交一稿；改不好保留原稿并标红，不悄悄放过。

    模型出错转成 502「暂时不能用」，真实原因（连不上、余额不足、限流）记日志给运营方查；没配密钥 503。
    """
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "文案生成暂时不能用，请稍后再试")
    allow = {s.phone for s in stores if s.phone}
    screen = scan_brief(brief.promo, brief.points, allow=allow)
    said = message(user.merchant, stores, products, brief, allow=allow, screen=screen)
    try:
        drafts = await generate(http, said, n=n, channel=brief.channel)
    except httpx.HTTPError as e:
        detail = e.response.text[:300] if isinstance(e, httpx.HTTPStatusError) else str(e)
        logger.error("营销文案生成失败：%s %s", type(e).__name__, detail)
        raise HTTPException(502, "文案生成暂时不能用，请稍后再试") from e

    missing = missing_fields(brief, products, stores)
    sparse = source_count(brief, products, stores) < XHS_SOURCE_MIN
    saved: list[Draft] = []
    for d in drafts:
        problems = problems_of(d, user.merchant, stores, products, brief, sparse=sparse)
        for _ in range(FIX_ROUNDS if problems else 0):
            better = await fix_draft(http, said, d, problems, brief.channel)
            if better is None:
                break
            # 只有真的改好了才换（违禁词更少、编造更少），不然保留原稿
            if len(better["flagged"]) < len(d["flagged"]) or (
                not better["flagged"]
                and len(problems_of(better, user.merchant, stores, products, brief, sparse=sparse)) < len(problems)
            ):
                d = better
                problems = problems_of(d, user.merchant, stores, products, brief, sparse=sparse)
            else:
                break
        # 话题不让模型数：少了补、多了截，这是确定的字符串，代码做最准（D-239）
        if brief.channel == "xhs":
            with_tags = ensure_tags(d["body"], user.merchant, stores)
            if with_tags != d["body"]:
                d = draft(with_tags, "xhs")
        c = MarketingContent(
            merchant_id=user.merchant_id,
            store_id=store_id,
            channel=brief.channel,
            body=d["body"],
            title=d["title"],
            tags=d["tags"],
            shots=d["shots"],
            product_ids=brief.product_ids,
            brief={"tone": brief.tone, "promo": brief.promo, "points": brief.points},
            flagged=d["flagged"],
            created_by=user.id,
        )
        db.add(c)
        needs = [*missing, *needs_of(d["body"])]
        # D-241：字数不达标只提示「还能补充」，不拦确认、也不再触发修稿
        if brief.channel == "xhs" and (hint := xhs_length_hint(d["body"], sparse=sparse)):
            needs.append(hint)
        saved.append(
            Draft(
                content=c,
                hint=d["hint"],
                needs=list(dict.fromkeys(needs)),
                warnings=claims_check(d["body"], f"{brief.promo} {brief.points}"),
            )
        )
    db.flush()
    return saved


# ---------- 确认、发布、导出、复制（B3-57、B3-59） ----------


def act(c: MarketingContent, action: str, user_id: int) -> None:
    """确认、发布、下架（docs/rules/marketing.md「商户操作」）。有违禁词、还有〔待补〕的不能确认。"""
    if action not in ACTIONS:
        raise HTTPException(400, "不认识的操作")
    label, allowed, to = ACTIONS[action]
    if c.status not in allowed:
        raise HTTPException(400, f"这条内容现在是「{STATUS[c.status]}」，不能{label}")
    now = utcnow()
    if to == "confirmed":
        c.flagged = check(c.body)
        if c.flagged:
            raise HTTPException(400, f"还有 {len(c.flagged)} 处违禁词，改掉才能确认")
        if PLACEHOLDER in c.body:
            raise HTTPException(400, "稿子里还有〔待补：…〕没补，补上真实信息才能确认")
        c.confirmed_by, c.confirmed_at = user_id, now
    elif to == "published":
        c.published_at = now
    elif to == "withdrawn":
        c.withdrawn_at = now
    c.status = to


def export_text(c: MarketingContent) -> str:
    """复制、导出用的全文：只有已确认、已发布的能导出；文末一定带「（内容由 AI 生成）」，正文里删了也加回来。"""
    if c.status not in EXPORT_FROM:
        raise HTTPException(400, "商户确认后才能复制、导出")
    body = c.body.replace(TEXT_FOOTER, "").rstrip()
    return f"{body}\n{TEXT_FOOTER}" if c.ai_generated else body


def copy_of(c: MarketingContent, user_id: int) -> MarketingContent:
    """历史稿复制一份成新草稿，商户接着改（B3-59）。违禁词按现在的规则重新查。"""
    new = MarketingContent(
        merchant_id=c.merchant_id,
        store_id=c.store_id,
        channel=c.channel,
        title=c.title,
        body=c.body,
        tags=list(c.tags),
        shots=list(c.shots),
        image_file_ids=list(c.image_file_ids),
        product_ids=list(c.product_ids),
        brief=dict(c.brief),
        flagged=check(c.body),
        ai_generated=c.ai_generated,
        source_id=c.id,
        created_by=user_id,
    )
    return new


def edit(c: MarketingContent, text: str) -> None:
    if c.status != "draft":
        raise HTTPException(400, "已经确认过的内容不能再改，可以「复制一份」重新编辑")
    text = text.strip()
    if not text:
        raise HTTPException(400, "内容不能是空的")
    c.body = text
    c.flagged = check(c.body)
    apply_shape(c)


# ---------- AI 配图（B4-52、D-237） ----------

IMAGE_SIZE = {
    "xhs": "1080*1440",
    "douyin": "720*1280",
    "moments": "1024*1024",
}  # 小红书 3:4、抖音 9:16、朋友圈方图；万相宽高都要在 512～1440
WEBP_QUALITY = 88

# 经营类别 → 画面里拍什么（场景图用：不指认具体商品，就不会画错商品）
SCENES = {
    "餐饮": "刚做好的一份本地小吃，冒着热气，放在小店的木桌上",
    "生鲜": "整齐摆在菜摊上的新鲜蔬菜水果，带着水珠",
    "便利店": "社区便利店干净的货架，商品摆放整齐",
    "烘焙": "刚出炉的面包和蛋糕摆在玻璃柜里",
    "理发美容": "干净明亮的社区理发店，理发椅和镜子",
    "洗衣": "洗干净叠好的衣物，挂在明亮的店里",
}
SCENE_FALLBACK = "社区小店的门面和商品"

# 商品外观（D-237）。文生图模型**不认识商品名字**：「洪湖莲藕」是「地名 + 品类」，模型只见过零星的莲藕图，
# 最容易就近画成白萝卜、山药。所以要给**外形**，不给名字。键是商品名里出现的词，命中就用它的描述。
# 没收录的商品退回经营类别的通用外观（画不出具体长相，也不会画成别的东西）。
PRODUCT_LOOKS = {
    # 生鲜
    "莲藕": "几节短粗的藕，表皮浅褐带泥点，断面露出排列成圈的小孔，藕肉粉白",
    "藕带": "一把细长白嫩的藕带（藕的嫩茎），顶端带小卷须，泡在水里",
    "藕": "几节短粗的藕，表皮浅褐带泥点，断面露出小孔，藕肉粉白",
    "红菜薹": "一把紫红色茎、带黄花和绿叶的菜薹，捆成一把",
    "菜薹": "一把紫红色茎、带黄花和绿叶的菜薹，捆成一把",
    "藜蒿": "一把细长的绿色野菜茎，带少量细叶，捆成一把",
    "青菜": "一把新鲜的小青菜，叶片翠绿挺括，根部带一点泥，捆成一把",
    "白菜": "一棵叶片紧实的大白菜，外叶青绿、菜心浅黄",
    "萝卜": "几根白萝卜，表皮白净，带一段青绿的叶子",
    "土豆": "几个带薄皮的黄皮土豆，表面有少量泥",
    "番茄": "几个红透的番茄，表皮光亮、带绿色蒂",
    "鸡蛋": "一板或一筐鸡蛋，蛋壳土黄色、大小不匀，垫着稻草",
    "砂糖橘": "一堆橙黄的小橘子，皮薄发亮，带几片绿叶",
    "橘子": "一堆橙黄的橘子，皮薄发亮，带几片绿叶",
    "苹果": "几个红润饱满的苹果，表皮有自然果点",
    "莲蓬": "几个绿色的鲜莲蓬，蜂窝状、顶面露出莲子，带一截绿茎",
    "草鱼": "一条整条的新鲜活草鱼，银灰鳞片、放在碎冰上",
    "小龙虾": "一堆煮熟的小龙虾，虾壳鲜红，堆在盘里",
    # 餐饮
    "热干面": "一碗拌好的热干面，碱水面条裹满褐色芝麻酱，上面撒着葱花和萝卜丁",
    "豆皮": "几块煎得金黄的豆皮，切开露出糯米、肉丁和香菇馅",
    "蛋酒": "一碗热蛋酒，米酒里飘着蛋花",
    "面窝": "几个中间带洞的圆形油炸饼（面窝），外圈厚、金黄酥脆，垫着纸",
    "糯米鸡": "几个裹面糊炸成金黄的糯米饭团（糯米鸡），切开露出油亮的糯米",
    "糊汤粉": "一碗奶白色的鱼糊汤，泡着细米粉，上面撒葱花和胡椒",
    "烧麦": "几个蒸好的烧麦，薄皮开口露出糯米馅，摆在竹笼里",
    "汤包": "一笼小汤包，薄皮褶子朝上，摆在竹笼屉里",
    "卤鸭脖": "堆在盘里的卤鸭脖，酱红油亮，表面裹着卤汁",
    "卤鸭锁骨": "几只酱红色的卤鸭锁骨，堆在盘里，骨头带肉",
    "卤藕片": "一盘切片的卤藕，藕片酱色、能看到孔洞",
    "卤鸭翅": "几只卤鸭翅，酱红油亮，堆在盘里",
    "卤豆干": "几块方形的卤豆干，酱褐色，表面有卤汁光泽",
    "绿豆糕": "几块方形的绿豆糕，浅黄绿色，表面压着花纹",
    "蛋糕": "一个圆形奶油蛋糕，表面抹面平整，摆着水果",
    "面包": "几个刚出炉的面包，表皮金黄，摆在藤篮里",
    "栗子": "剥开的栗子，露出金黄的栗肉",
    # 便利店
    "矿泉水": "一瓶透明瓶装矿泉水，瓶身有标签，瓶壁挂着水珠",
    "牛奶": "一盒或一瓶纯牛奶，包装干净，摆在冷柜前",
    "方便面": "一桶或一包方便面，包装完整，旁边放着泡好的面碗",
    "啤酒": "一瓶或一罐啤酒，瓶身带水珠，放在桌上",
    "雪糕": "一支雪糕或冰淇淋，包装拆开、冒着冷气",
    "抽纸": "一包抽纸，包装完整，抽口露出白色纸巾",
    "电池": "几节圆柱形五号电池，摆在一起，能看到正负极",
    # 烘焙
    "吐司": "一条切片吐司，外皮金黄、切面白色蓬松",
    "蛋挞": "几个刚出炉的蛋挞，酥皮分层、中间蛋液金黄微焦，装在锡纸托里",
    "桃酥": "几块圆形桃酥，表面开裂、撒着芝麻，摆在盘里",
    "牛角": "几个金黄的牛角包（可颂），层次分明、弯月形",
    "生日蛋糕": "一个圆形生日蛋糕，抹面平整、插着蜡烛",
    # 洗衣（服务门店也会给收洗衣物配图）
    "羽绒服": "一件洗干净挂起来的羽绒服，蓬松、带帽子",
    "羊绒大衣": "一件挂在衣架上的羊绒大衣，面料细腻、垂顺",
}

# 经营类别没收录商品时的通用外观：只描述「看起来像什么」，不猜具体品种
CATEGORY_LOOKS = {
    "生鲜": "新鲜、外形完整、带自然水汽的当季蔬菜或水果",
    "餐饮": "刚出锅、装在碗盘里的家常吃食，冒着热气",
    "便利店": "包装完好的瓶装或袋装日用商品",
    "烘焙": "刚出炉、表皮金黄的西点",
    "理发美容": "干净整洁的理发工具和门店一角",
    "洗衣": "叠放整齐、干净的衣物",
}


def look_of(product: ShopProduct | None, category: str) -> str:
    """商品名 → 外观描述。先按商品名里的词找，找不到用经营类别的通用外观。

    按词长从长到短找：不然「卤藕片」会先命中「藕」，画成一节生藕——长词更具体，优先级要高。
    """
    name = product.name if product else ""
    for word in sorted(PRODUCT_LOOKS, key=len, reverse=True):
        if word in name:
            return PRODUCT_LOOKS[word]
    return CATEGORY_LOOKS.get(category, "一件外形清晰的商品")


def scene_of(category: str) -> str:
    return SCENES.get(category, SCENE_FALLBACK)


def image_prompt(
    merchant: Merchant,
    products: list[ShopProduct],
    c: MarketingContent,
    *,
    scene_only: bool = False,
    strict: bool = False,
) -> str:
    """万相的提示词（D-237）。

    三个改法，都是对着「画成白萝卜」这个错来的：

    1. **给外观不给名字**：`PRODUCT_LOOKS` 把「洪湖莲藕」换成「短粗的藕节、断面有孔」；名字交给模型只会让它猜。
    2. **只画一样**：原来把所有商品用「、」拼在一起，模型会把几样东西搅成一团；现在只取第一样。
    3. **主体压过场景**：明确写出主体占画面一半以上，场景降级为背景，避免「一堆蔬菜」把商品吞掉。

    图上不要文字（店名、价格由文案写，万相写中文字常错）。
    """
    if scene_only or not products:
        return (
            f"写实摄影风格，社区小店的宣传配图。场景：{scene_of(merchant.category)}。"
            "自然光，色彩干净明亮，构图简洁，有生活气息。"
            "画面里不要出现任何文字、招牌字、价格牌、水印和人脸特写。"
        )
    subject = products[0]  # 只画第一样，多件会被画成一堆不明物体
    look = look_of(subject, merchant.category)
    force = "，只画这一样，不要拼盘、不要组合其他东西" if strict else ""
    return (
        f"写实摄影风格，社区小店的宣传配图。"
        f"画面主体（必须画对）：{look}{force}。"
        f"主体放在画面中央，占画面一半以上，正面清晰、对焦准确。"
        f"背景：{scene_of(merchant.category)}，虚化，不要抢主体。"
        "自然光，色彩干净明亮，构图简洁，有生活气息。"
        "画面里不要出现任何文字、招牌字、价格牌、水印和人脸特写。"
    )


def verify_prompt(name: str) -> str:
    """生成完拿看图模型验一遍：画的是不是那样东西。只让它回 JSON，好解析。"""
    return (
        "你是一个严格的选图员。看这张图，回答两个问题：\n"
        f"1. 图里最主要的那样东西是什么？\n"
        f"2. 它和「{name}」是同一样东西吗？\n"
        "判断标准：外形对得上才算 true；画成了别的品类（比如莲藕画成白萝卜、山药）算 false；"
        "看不出是什么、或者画面里没有主体也算 false。名字里的地名、品牌不影响判断，只看东西本身。\n"
        '只回一行 JSON，不要解释、不要代码块：{"what":"图里的东西","match":true,"why":"一句话"}'
    )


def parse_verdict(text: str) -> tuple[bool, str]:
    """从模型的回话里抠出 {"match":..., "what":...}。抠不出、看不懂一律判 false（错的图不能放出去）。"""
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return False, "看不懂校验结果"
    try:
        data = json.loads(text[start : end + 1])
    except ValueError:
        return False, "看不懂校验结果"
    if not isinstance(data, dict):
        return False, "看不懂校验结果"
    return data.get("match") is True, str(data.get("what", ""))[:40]


def verify_image(http: httpx.Client, db: Session, data: bytes, name: str) -> tuple[bool | None, str]:
    """看图校验刚生成的配图（约 0.0044 元一次，相对 0.14 元一张的生成费很便宜）。

    三种结果：`True` 画对了；`False` 画成了别的东西（what 里是画成了什么）；`None` 校验做不了
    （没配百炼密钥、模型连不上）——这种情况不拦，照常出图并记日志，和「相册没配模型就按关键词拆」一个思路：
    宁可少一道校验，也不要因为校验不可用让整个功能不可用。
    """
    try:
        result = vision.describe_bytes(http, db, data, verify_prompt(name), caller="marketing_verify")
    except RuntimeError as e:  # AiError 也是 RuntimeError：没配密钥、额度、内容审核没过
        logger.warning("营销配图校验跳过（%s 没验）: %s", name, e)
        return None, "校验不可用"
    return parse_verdict(result.text)


def one_image(http: httpx.Client, db: Session, prompt: str, c: MarketingContent) -> bytes:
    """生成一张并下载回来（0.14 元），失败照旧抛 AiError。"""
    result = ai_image.text_to_image(http, db, prompt, size=IMAGE_SIZE[c.channel], caller="marketing")
    return ai_client.download(http, result.urls[0])


def content_id(c: MarketingContent) -> str:
    """写进配图隐式标识的内容编号（GB 45438），从文件能追到是哪一条营销内容。"""
    return f"hys-marketing-{c.id}"


def encode_webp(data: bytes, cid: str) -> bytes:
    """万相的图 → 画上「AI 生成」、带隐式标识的 WebP（A2-63，backend/app/ai/label.py）。"""
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, Image.DecompressionBombError) as e:
        raise ai_client.AiError("万相返回的结果不是图片") from e
    return label.webp(label.stamp(img), cid, WEBP_QUALITY)


def generate_checked(
    http: httpx.Client,
    db: Session,
    merchant: Merchant,
    products: list[ShopProduct],
    c: MarketingContent,
    mode: str,
) -> tuple[bytes, str]:
    """生成一张**验过**的图，返回 (图片字节, 类型)。类型是 product（商品图）或 scene（场景图）。

    商品图最多试 IMAGE_ATTEMPTS 次（第二次用更严格的提示词）；都不对时：`auto` 退成场景图，
    `product` 直接报错——**宁可没有图，也不给一张画错商品的图**（错图会被商户当成实拍发出去）。
    """
    scene = image_prompt(merchant, products, c, scene_only=True)
    if mode == "scene" or not products:
        return one_image(http, db, scene, c), "scene"
    name = products[0].name
    what = ""
    for attempt in range(IMAGE_ATTEMPTS):
        data = one_image(http, db, image_prompt(merchant, products, c, strict=attempt > 0), c)
        if not IMAGE_VERIFY:
            return data, "product"
        ok, what = verify_image(http, db, data, name)
        if ok is not False:  # True 画对了；None 校验不可用，都不拦
            return data, "product"
        logger.info("营销配图没画对（第 %s/%s 次）：「%s」画成了「%s」", attempt + 1, IMAGE_ATTEMPTS, name, what)
    if mode == "auto":
        logger.warning("营销配图两次都没画对「%s」（最后一次画成「%s」），退成场景图", name, what)
        return one_image(http, db, scene, c), "scene"
    raise HTTPException(422, f"这次没画对（画成了「{what or '别的东西'}」），再试一次，或者自己拍一张上传")


def image_mode() -> str:
    """配图模式：配置写错就当默认的 auto，不让一个错的环境变量把功能打死。"""
    mode = config.MARKETING_IMAGE_MODE
    return mode if mode in IMAGE_MODES else IMAGE_MODE_DEFAULT


def add_image(
    db: Session, c: MarketingContent, merchant: Merchant, products: list[ShopProduct]
) -> tuple[StoredFile, str]:
    """给一条草稿配一张 AI 图：生成 → 看图校验 → 写「AI 生成」标识 → 存进营销内容的桶，返回 (文件, 类型)。

    生成或校验里出错（没配密钥、额度、内容审核、两次都没画对）由接口转成给商户看的话。
    """
    if c.status != "draft":
        raise HTTPException(400, "已经确认过的内容不能再加图，可以「复制一份」再配")
    if len(c.image_file_ids) >= IMAGES_MAX:
        raise HTTPException(400, f"一条内容最多配 {IMAGES_MAX} 张图，先删掉一张")
    with ai_client.new_http() as http:
        data, kind = generate_checked(http, db, merchant, products, c, image_mode())
        payload = encode_webp(data, content_id(c))
    f = StoredFile(
        service=BUCKET.domain,
        key=storage.new_key("image/webp"),
        filename=f"marketing-{c.id}-{len(c.image_file_ids) + 1}.webp",
        content_type="image/webp",
        size=len(payload),
        uploader=f"merchant:{c.created_by}",
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    storage.put_bytes(BUCKET, f.key, payload, "image/webp")
    db.add(f)
    db.flush()
    c.image_file_ids = [*c.image_file_ids, f.id]
    return f, kind


def remove_image(c: MarketingContent, file_id: int) -> None:
    if c.status != "draft":
        raise HTTPException(400, "已经确认过的内容不能再改")
    if file_id not in c.image_file_ids:
        raise HTTPException(404, "没有这张图")
    c.image_file_ids = [i for i in c.image_file_ids if i != file_id]


def image_links(db: Session, c: MarketingContent) -> list[dict]:
    out = []
    for fid in c.image_file_ids:
        f = db.get(StoredFile, fid)
        if f:
            out.append({"id": f.id, "url": storage.temp_link(BUCKET, f.key)})
    return out


# ---------- 社区推送（B4-54、B4-55） ----------


def week_start(day: date) -> date:
    return day - timedelta(days=day.weekday())


def push(db: Session, c: MarketingContent) -> dict:
    """推给打开了「接收周边商户消息」的居民；每户每周（周一到周日）最多收 2 条，收满的这周不推。一条内容只推一次。"""
    if c.status not in SHOW_FROM:
        raise HTTPException(400, "发布到周边好店之后才能推送")
    if c.pushed_at is not None:
        raise HTTPException(400, "这条已经推送过了，一条内容只推一次")
    since = cn_day_start(week_start(cn_today()))
    received = dict(
        db.execute(
            select(MarketingPush.house_id, func.count(func.distinct(MarketingPush.content_id)))
            .where(MarketingPush.created_at >= since)
            .group_by(MarketingPush.house_id)
        ).all()
    )
    residents = db.scalars(
        select(Resident)
        .join(MarketingOptin, MarketingOptin.resident_id == Resident.id)
        .where(Resident.activated, Resident.house_id.is_not(None))
        .order_by(Resident.id)
    ).all()
    houses: dict[int, list[Resident]] = {}
    for r in residents:
        houses.setdefault(r.house_id, []).append(r)
    sent_houses, sent_people, full = 0, 0, 0
    now = utcnow()
    for house_id, people in houses.items():
        if received.get(house_id, 0) >= PUSH_PER_WEEK:
            full += 1
            continue
        db.add_all(MarketingPush(content_id=c.id, resident_id=r.id, house_id=house_id, created_at=now) for r in people)
        shop_notify.content_pushed(db, c, people)  # 居民端「消息」里也收到一条（D-229）
        sent_houses += 1
        sent_people += len(people)
    c.pushed_at = now
    return {"households": sent_houses, "residents": sent_people, "skipped_full": full, "per_week": PUSH_PER_WEEK}


def set_optin(db: Session, resident: Resident, on: bool) -> bool:
    row = db.scalar(select(MarketingOptin).where(MarketingOptin.resident_id == resident.id))
    if on and not row:
        db.add(MarketingOptin(resident_id=resident.id))
    elif not on and row:
        db.delete(row)
    return on


def optin_of(db: Session, resident: Resident) -> bool:
    return db.scalar(select(MarketingOptin.id).where(MarketingOptin.resident_id == resident.id)) is not None


# ---------- 居民端展示、浏览点击（B5-52、B5-53） ----------


def visible(db: Session, c: MarketingContent | None) -> bool:
    """居民看得到：已发布，商户能正常使用（停用的商户内容下架）。

    商户行查不到就按看不到处理：演示数据重建、商户被删之后，老内容还挂在 `marketing_content` 里，
    这里直接 `.status` 会抛 AttributeError，`POST /shops/posts/seen` 就 500（ui-check 反复红的那一页）。
    """
    if c is None or c.status not in SHOW_FROM:
        return False
    merchant = db.get(Merchant, c.merchant_id)
    if merchant is None:  # 商户没了，内容等于下架
        return False
    return bool(MERCHANT_STATUS.get(merchant.status, (None, None, False))[2])


def record(db: Session, c: MarketingContent, resident: Resident, kind: str) -> bool:
    """记一次浏览或点击；同一位居民同一天同一种只记一次。返回这次有没有新记。"""
    if kind not in EVENTS:
        raise HTTPException(400, "只记浏览和点击")
    insert_event = sqlite_insert if db.get_bind().dialect.name == "sqlite" else pg_insert
    event = (
        insert_event(MarketingEvent)
        .values(content_id=c.id, resident_id=resident.id, kind=kind, day=cn_today())
        .on_conflict_do_nothing(index_elements=["content_id", "resident_id", "kind", "day"])
        .returning(MarketingEvent.id)
    )
    if db.scalar(event) is None:
        return False
    if kind == "click":
        db.execute(
            MarketingPush.__table__.update()
            .where(
                MarketingPush.content_id == c.id,
                MarketingPush.resident_id == resident.id,
                MarketingPush.opened_at.is_(None),
            )
            .values(opened_at=utcnow())
        )
    return True


def stats(db: Session, content_ids: list[int]) -> dict[int, dict]:
    """每条内容：浏览人次、浏览人数、点击人次、点击人数、推给几户、几人打开了推送。"""
    out = {i: {"views": 0, "viewers": 0, "clicks": 0, "clickers": 0, "pushed": 0, "opened": 0} for i in content_ids}
    if not content_ids:
        return out
    for cid, kind, times, people in db.execute(
        select(
            MarketingEvent.content_id,
            MarketingEvent.kind,
            func.count(),
            func.count(func.distinct(MarketingEvent.resident_id)),
        )
        .where(MarketingEvent.content_id.in_(content_ids))
        .group_by(MarketingEvent.content_id, MarketingEvent.kind)
    ):
        if kind == "view":
            out[cid]["views"], out[cid]["viewers"] = times, people
        else:
            out[cid]["clicks"], out[cid]["clickers"] = times, people
    for cid, houses, opened in db.execute(
        select(
            MarketingPush.content_id,
            func.count(func.distinct(MarketingPush.house_id)),
            func.count(MarketingPush.opened_at),
        )
        .where(MarketingPush.content_id.in_(content_ids))
        .group_by(MarketingPush.content_id)
    ):
        out[cid]["pushed"], out[cid]["opened"] = houses, opened
    return out


# ---------- 内容抽查（B5-54）：违禁词 + 事实 ----------

# 「9.9 元」「15 块」，口语的「9块9」「2块5」是 9.9、2.5
PRICE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:元|块)(?:(\d)(?![\d.]))?")


def _price(m: re.Match) -> str:
    return f"{float(m[1]) + (int(m[2]) / 10 if m[2] else 0):g}"


PHONE = re.compile(r"(?<!\d)1\d{10}(?!\d)")


def fact_check(
    text: str, merchant: Merchant, stores: list[MerchantStore], products: list[ShopProduct], brief: dict
) -> list[str]:
    """稿子里的价格、手机号要能在商户给的信息里找到：商品单价、这次填的「这次推」「卖点」、门店电话。找不到的列出来。"""
    given = " ".join([brief.get("promo", ""), brief.get("points", "")])
    prices = {f"{p.price_fen / 100:g}" for p in products if p.price_fen} | {_price(m) for m in PRICE.finditer(given)}
    problems = [f"价格「{m[0]}」商户没给过" for m in PRICE.finditer(text) if _price(m) not in prices]
    phones = {s.phone for s in stores if s.phone} | set(PHONE.findall(given))
    problems += [f"电话「{m}」不是门店电话" for m in PHONE.findall(text) if m not in phones]
    return problems
