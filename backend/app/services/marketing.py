"""营销内容（B）：违禁词检查（B2-59）、按渠道生成文案（B2-58）；确认、发布、导出、复制（B3-57、B3-59）、
小红书笔记和抖音脚本拆格式（B4-53、B3-58）、AI 配图（B4-52）、社区推送和每户每周上限（B4-54、B4-55）、
居民端周边好店展示和浏览点击统计（B5-52、B5-53）、内容抽查（B5-54）。规则见 docs/rules/marketing.md。

文案由「营销文案」智能体（agents/marketing-copy/）写：店名、地址、商品和价格从商户资料和商品表取，商户这次填的「这次推」
「卖点」照原话给，拼成一条用户消息，一次并发要 3 稿。模型写完、商户改完都用 check() 再查一遍违禁词。
"""

import asyncio
import io
import logging
import re
from dataclasses import dataclass, field
from datetime import date, timedelta

import httpx
from fastapi import HTTPException
from PIL import Image, UnidentifiedImageError
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config
from ..agent.definition import load_agent
from ..agent.llm import complete
from ..ai import client as ai_client
from ..ai import image as ai_image
from ..ai import label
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
    DRAFTS_PER_RUN,
    EVENTS,
    EXPORT_FROM,
    IMAGES_MAX,
    PLACEHOLDER,
    PUSH_PER_WEEK,
    SHOW_FROM,
    STATUS,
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


def message(merchant: Merchant, stores: list[MerchantStore], products: list[ShopProduct], brief: Brief) -> str:
    """拼给模型的用户消息，格式和评测集（agents/evals/marketing-copy.toml）一样。没有的项不写，模型会写〔待补：…〕。"""
    parts = [
        f"渠道：{CHANNELS[brief.channel]}",
        f"风格：{brief.tone}",
        f"店名：{stores[0].name if len(stores) == 1 else merchant.name}",
        f"经营类别：{merchant.category}",
    ]
    if products:
        parts.append("商品：" + "、".join(p.name + (f" {_yuan(p.price_fen)}" if p.price_fen else "") for p in products))
    if brief.promo:
        parts.append(f"这次推：{brief.promo}")
    if brief.points:
        parts.append(f"卖点：{brief.points}")
    if addresses := [s.address for s in stores if s.address]:
        parts.append("地址：" + "；".join(addresses))
    if hours := {s.hours for s in stores if s.hours}:
        parts.append("营业时间：" + "、".join(sorted(hours)))
    return "。".join(parts) + "。"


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
        TAG_HEAD.match(lines[-1]) or (TAG.search(lines[-1]) and not TAG.sub("", TAG_HEAD.sub("", lines[-1])).strip())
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


def draft(text: str, channel: str = "moments") -> dict:
    """模型的一稿 → 稿子正文、给商户的提示、违禁词、按渠道拆出来的格式。"""
    # 「提示：」是写给商户的话，不是稿子：照提示词放在最后一行，模型有时放到中间（抖音脚本的镜头前面），一律拿出来
    lines = text.strip().splitlines()
    hints = [ln.strip().removeprefix(HINT).strip() for ln in lines if ln.strip().startswith(HINT)]
    body = "\n".join(ln for ln in lines if not ln.strip().startswith(HINT)).strip()
    return {"body": body, "hint": "；".join(hints), "flagged": check(body), **shape(channel, body)}


async def generate(
    http: httpx.AsyncClient, user_message: str, n: int = DRAFTS_PER_RUN, channel: str = "moments"
) -> list[dict]:
    """并发要 n 稿。模型接口出错直接抛出（httpx.HTTPError、没配密钥时 RuntimeError），由接口转成给商户看的话。"""
    messages = [{"role": "system", "content": load_agent(AGENT).prompt}, {"role": "user", "content": user_message}]
    replies = await asyncio.gather(*(complete(http, messages, []) for _ in range(n)))
    return [draft(r["content"] or "", channel) for r in replies]


async def create_drafts(
    db: Session,
    http: httpx.AsyncClient,
    user: MerchantUser,
    stores: list[MerchantStore],
    products: list[ShopProduct],
    brief: Brief,
    store_id: int | None,
    n: int = DRAFTS_PER_RUN,
) -> list[tuple[MarketingContent, str]]:
    """按要求写 n 稿存成草稿（不 commit），返回 (内容, 给商户的提示)。「AI 营销」页一次 3 稿，AI 店长一次 1 稿（D-217）。

    模型出错转成 502「暂时不能用」，真实原因（连不上、余额不足、限流）记日志给运营方查；没配密钥 503。
    """
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(503, "文案生成暂时不能用，请稍后再试")
    try:
        drafts = await generate(http, message(user.merchant, stores, products, brief), n=n, channel=brief.channel)
    except httpx.HTTPError as e:
        detail = e.response.text[:300] if isinstance(e, httpx.HTTPStatusError) else str(e)
        logger.error("营销文案生成失败：%s %s", type(e).__name__, detail)
        raise HTTPException(502, "文案生成暂时不能用，请稍后再试") from e
    saved = []
    for d in drafts:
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
        saved.append((c, d["hint"]))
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


# ---------- AI 配图（B4-52） ----------

IMAGE_SIZE = {
    "xhs": "1080*1440",
    "douyin": "720*1280",
    "moments": "1024*1024",
}  # 小红书 3:4、抖音 9:16、朋友圈方图；万相宽高都要在 512～1440
WEBP_QUALITY = 88

# 经营类别 → 画面里拍什么
SCENES = {
    "餐饮": "刚做好的一份本地小吃，冒着热气，放在小店的木桌上",
    "生鲜": "整齐摆在菜摊上的新鲜蔬菜水果，带着水珠",
    "便利店": "社区便利店干净的货架，商品摆放整齐",
    "烘焙": "刚出炉的面包和蛋糕摆在玻璃柜里",
    "理发美容": "干净明亮的社区理发店，理发椅和镜子",
    "洗衣": "洗干净叠好的衣物，挂在明亮的店里",
}


def image_prompt(merchant: Merchant, products: list[ShopProduct], c: MarketingContent) -> str:
    """万相的提示词：按经营类别和这条内容写到的商品，写实摄影风格；图上不要文字（店名、价格由文案写，图上的字万相常写错）。"""
    things = "、".join(p.name for p in products) or merchant.category
    scene = SCENES.get(merchant.category, "社区小店的门面和商品")
    return (
        f"写实摄影风格，社区小店的宣传配图。画面主体：{things}。场景：{scene}。"
        "自然光，色彩干净明亮，构图简洁，有生活气息。画面里不要出现任何文字、招牌字、价格牌、水印和人脸特写。"
    )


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


def add_image(db: Session, c: MarketingContent, merchant: Merchant, products: list[ShopProduct]) -> StoredFile:
    """给一条草稿配一张 AI 图：万相文生图 → 画上「AI 生成」、带隐式标识的 WebP（A2-63）→ 存进营销内容的桶。
    万相出错（没配密钥、额度、内容审核）抛 AiError，由接口转成给商户看的话。"""
    if c.status != "draft":
        raise HTTPException(400, "已经确认过的内容不能再加图，可以「复制一份」再配")
    if len(c.image_file_ids) >= IMAGES_MAX:
        raise HTTPException(400, f"一条内容最多配 {IMAGES_MAX} 张图，先删掉一张")
    with ai_client.new_http() as http:
        result = ai_image.text_to_image(
            http, db, image_prompt(merchant, products, c), size=IMAGE_SIZE[c.channel], caller="marketing"
        )
        data = encode_webp(ai_client.download(http, result.urls[0]), content_id(c))
    f = StoredFile(
        service=BUCKET.domain,
        key=storage.new_key("image/webp"),
        filename=f"marketing-{c.id}-{len(c.image_file_ids) + 1}.webp",
        content_type="image/webp",
        size=len(data),
        uploader=f"merchant:{c.created_by}",
        status=UPLOAD_DONE,
        done_at=utcnow(),
    )
    storage.put_bytes(BUCKET, f.key, data, "image/webp")
    db.add(f)
    db.flush()
    c.image_file_ids = [*c.image_file_ids, f.id]
    return f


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
    """居民看得到：已发布，商户能正常使用（停用的商户内容下架）。"""
    if c is None or c.status not in SHOW_FROM:
        return False
    return MERCHANT_STATUS[db.get(Merchant, c.merchant_id).status][2]


def record(db: Session, c: MarketingContent, resident: Resident, kind: str) -> bool:
    """记一次浏览或点击；同一位居民同一天同一种只记一次。返回这次有没有新记。"""
    if kind not in EVENTS:
        raise HTTPException(400, "只记浏览和点击")
    day = cn_today()
    exists = db.scalar(
        select(MarketingEvent.id).where(
            MarketingEvent.content_id == c.id,
            MarketingEvent.resident_id == resident.id,
            MarketingEvent.kind == kind,
            MarketingEvent.day == day,
        )
    )
    if exists:
        return False
    db.add(MarketingEvent(content_id=c.id, resident_id=resident.id, kind=kind, day=day))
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
