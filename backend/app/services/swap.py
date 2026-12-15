"""邻里闲置（A，D-132）：转存照片、识图估价、违禁拦截、发布、我想要、选人、标记已出。规则见 docs/rules/swap.md。

- 照片：居民用居民端统一的拍照组件传（POST /api/resident/uploads，报修照片桶），识别时由中台读原图，转正、压成大图和
  缩略图存进 hys-swap（services/photos.py），建 swap_photo；发布时挂到闲置上。没发布的照片留着不影响别人。
- 识图（app/ai/vision.py）：几张一起看，回 JSON：物品名、分类、成色、参考价、标题、描述、像不像违禁物品。
  模型说的分类、成色不在规则里的按「其他」「轻微使用痕迹」，参考价限在 0～最高标价。只是草稿，居民改了再发。
- 违禁：发布、改标题描述时按 rules.BANNED 查词；识图认出违禁类别的，发布时也拦（ai.banned）。
"""

import json
import re
import tempfile
from pathlib import Path

import httpx
from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai import client, vision
from ..config import DASHSCOPE_API_KEY
from ..models.houses import Resident
from ..models.storage import StoredFile
from ..models.swap import SwapItem, SwapPhoto, SwapWant
from ..rules import swap as rules
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from . import notify, photos
from .storage import finish_upload

SERVICE = "swap"
UPLOAD_SERVICE = "tickets"  # 居民端统一的拍照组件传进报修照片桶（docs/resident-api.md「上传」）
BUCKET = BUCKETS[SERVICE]
VISION_SIDE = 1024  # 给识图模型的图长边：认物品够了，省 token

PROMPT = f"""这是社区居民要转让的闲置物品照片（可能几张拍的是同一件东西）。请看图后只回一个 JSON，不要别的文字：
{{"name": "物品名，如 儿童自行车", "category": "分类键", "condition": "成色键", "price": 参考价（整数，元），
"title": "发布标题，15 字以内，口语", "description": "描述，60 字以内：品牌型号（看得出的话）、尺寸、成色、配件，不编造看不出的信息",
"banned": "如果是违禁物品，写类别名，否则空字符串"}}
分类键只能是：{"、".join(f"{k}（{v}）" for k, v in rules.CATEGORIES.items())}
成色键只能是：{"、".join(f"{k}（{v}）" for k, v in rules.CONDITIONS.items())}
参考价按二手市场行情估，一般是新品价的一到五成；不值钱的小物件给 0（免费送）。
违禁类别只能是：{"、".join(rules.BANNED)}。"""


def uploader_of(me: Resident) -> str:
    return f"resident:{me.id}"


# ---- 照片 ----


def take_photos(db: Session, me: Resident, file_ids: list[int]) -> list[SwapPhoto]:
    """居民刚传好的照片转存进 hys-swap（不是本人传的和不存在一样，404）。"""
    if not rules.PHOTOS_MIN <= len(file_ids) <= rules.PHOTOS_MAX:
        raise HTTPException(400, f"拍 {rules.PHOTOS_MIN}～{rules.PHOTOS_MAX} 张")
    out = []
    for sort, fid in enumerate(file_ids):
        f = finish_upload(db, fid, uploader_of(me), UPLOAD_SERVICE)
        p = photos.from_bytes(db, SERVICE, storage.read(BUCKETS[UPLOAD_SERVICE], f.key), f.filename, uploader_of(me))
        row = SwapPhoto(
            resident_id=me.id,
            file_id=p.large.id,
            thumb_id=p.thumb.id,
            width=p.width,
            height=p.height,
            sort=sort,
        )
        db.add(row)
        out.append(row)
    db.flush()
    return out


def photo_links(db: Session, rows: list[SwapPhoto]) -> list[dict]:
    files = {
        f.id: f
        for f in db.scalars(
            select(StoredFile).where(StoredFile.id.in_([r.file_id for r in rows] + [r.thumb_id for r in rows]))
        )
    }
    return [
        {
            "id": r.id,
            "url": storage.temp_link(BUCKET, files[r.file_id].key, photos.LINK_SECONDS),
            "thumb": storage.temp_link(BUCKET, files[r.thumb_id].key, photos.LINK_SECONDS),
            "width": r.width,
            "height": r.height,
        }
        for r in sorted(rows, key=lambda r: r.sort)
    ]


# ---- 识图估价 ----


def ask_vision(http: httpx.Client, db: Session, images: list[Path], prompt: str) -> str:
    """问识图模型，返回它的原话。测试里换成假的。"""
    return vision.describe_many(http, db, images, prompt, caller="swap").text


def parse(text: str) -> dict:
    """模型的回答 → 规整的草稿：分类、成色不在规则里的给默认值，价钱限在范围里，字数截到上限。"""
    match = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(match.group(0)) if match else {}
    except json.JSONDecodeError:
        data = {}
    if not isinstance(data, dict):
        data = {}
    try:
        price = int(float(data.get("price") or 0))
    except (TypeError, ValueError):
        price = 0
    category = str(data.get("category") or "")
    condition = str(data.get("condition") or "")
    banned = str(data.get("banned") or "").strip()
    return {
        "name": str(data.get("name") or "").strip()[:30],
        "category": category if category in rules.CATEGORIES else "other",
        "condition": condition if condition in rules.CONDITIONS else "good",
        "price": min(max(price, 0), rules.PRICE_MAX_YUAN),
        "title": str(data.get("title") or data.get("name") or "").strip()[: rules.TITLE_MAX],
        "description": str(data.get("description") or "").strip()[: rules.DESC_MAX],
        "banned": banned if banned in rules.BANNED else "",
    }


def recognize(http: httpx.Client, db: Session, rows: list[SwapPhoto]) -> dict:
    """几张照片一起给识图模型看，返回草稿。没配模型、模型出错返回 502/503，居民可以手动填。"""
    if not (DASHSCOPE_API_KEY or vision.ictrek_available()):
        raise HTTPException(503, "识图服务还没开通，请手动填写")
    with tempfile.TemporaryDirectory() as tmp:
        paths = []
        for i, r in enumerate(rows):
            path = Path(tmp) / f"{i}.webp"
            path.write_bytes(storage.read(BUCKET, db.get(StoredFile, r.file_id).key))
            paths.append(path)
        try:
            text = ask_vision(http, db, paths, PROMPT)
        except (client.AiError, httpx.HTTPError) as e:
            raise HTTPException(502, "识图服务暂时连不上，请稍后再试，或者手动填写") from e
    return parse(text)


# ---- 违禁 ----


def banned_in(text: str) -> list[str]:
    """文字里出现的违禁类别。"""
    return [kind for kind, words in rules.BANNED.items() if any(w in text for w in words)]


def check_banned(title: str, description: str, ai: dict | None) -> None:
    kinds = banned_in(f"{title}\n{description}")
    if ai and ai.get("banned") in rules.BANNED and ai["banned"] not in kinds:
        kinds.append(ai["banned"])
    if kinds:
        raise HTTPException(400, f"{'、'.join(kinds)}不能在邻里闲置里转让，请改一下再发")


# ---- 发布与状态 ----


def check_fields(title: str, description: str, category: str, condition: str, price_yuan: float, pickup: str) -> None:
    if not title.strip():
        raise HTTPException(400, "写个标题")
    if len(title) > rules.TITLE_MAX or len(description) > rules.DESC_MAX or len(pickup) > rules.PICKUP_MAX:
        raise HTTPException(
            400,
            f"标题不超过 {rules.TITLE_MAX} 字，描述不超过 {rules.DESC_MAX} 字，自提地点不超过 {rules.PICKUP_MAX} 字",
        )
    if category not in rules.CATEGORIES or condition not in rules.CONDITIONS:
        raise HTTPException(400, "选一个分类和成色")
    if not 0 <= price_yuan <= rules.PRICE_MAX_YUAN:
        raise HTTPException(400, f"标价在 0～{rules.PRICE_MAX_YUAN} 元之间，0 元是免费送")


def publish(
    db: Session,
    me: Resident,
    photo_ids: list[int],
    *,
    title: str,
    description: str,
    category: str,
    condition: str,
    price_yuan: float,
    pickup: str,
    ai: dict | None,
) -> SwapItem:
    check_fields(title, description, category, condition, price_yuan, pickup)
    check_banned(title, description, ai)
    if not rules.PHOTOS_MIN <= len(photo_ids) <= rules.PHOTOS_MAX:
        raise HTTPException(400, f"配 {rules.PHOTOS_MIN}～{rules.PHOTOS_MAX} 张照片")
    rows = {p.id: p for p in db.scalars(select(SwapPhoto).where(SwapPhoto.id.in_(photo_ids)))}
    if any(pid not in rows or rows[pid].resident_id != me.id or rows[pid].item_id for pid in photo_ids):
        raise HTTPException(404, "照片找不到了，请重新拍")
    item = SwapItem(
        resident_id=me.id,
        title=title.strip(),
        description=description.strip(),
        category=category,
        condition=condition,
        price_fen=round(price_yuan * 100),
        pickup=pickup.strip(),
        ai=ai,
    )
    db.add(item)
    db.flush()
    for sort, pid in enumerate(photo_ids):
        rows[pid].item_id, rows[pid].sort = item.id, sort
    db.commit()
    return item


def item_of(db: Session, item_id: int) -> SwapItem:
    """小区里的一件闲置；下架的只有卖家自己看得到（由调用方再判断）。"""
    item = db.get(SwapItem, item_id)
    if item is None:
        raise HTTPException(404, "没有这件闲置")
    return item


def visible(item: SwapItem, me: Resident) -> bool:
    return item.resident_id == me.id or item.status != "off"


def own_item(db: Session, me: Resident, item_id: int) -> SwapItem:
    item = item_of(db, item_id)
    if item.resident_id != me.id:
        raise HTTPException(404, "没有这件闲置")
    return item


def update(db: Session, item: SwapItem, **fields) -> SwapItem:
    if item.status in ("sold",):
        raise HTTPException(400, "已经出了的不能再改")
    merged = {
        "title": item.title,
        "description": item.description,
        "category": item.category,
        "condition": item.condition,
        "price_yuan": item.price_fen / 100,
        "pickup": item.pickup,
        **{k: v for k, v in fields.items() if v is not None},
    }
    check_fields(**merged)
    check_banned(merged["title"], merged["description"], None)
    item.title, item.description = merged["title"].strip(), merged["description"].strip()
    item.category, item.condition, item.pickup = merged["category"], merged["condition"], merged["pickup"].strip()
    item.price_fen = round(merged["price_yuan"] * 100)
    item.updated_at = utcnow()
    db.commit()
    return item


def wants_of(db: Session, item: SwapItem) -> list[SwapWant]:
    return list(db.scalars(select(SwapWant).where(SwapWant.item_id == item.id).order_by(SwapWant.id)))


def want(db: Session, me: Resident, item: SwapItem, note: str) -> SwapWant:
    """点「我想要」：同一件只留一次，再点是改留言。撤回过的再点算重新想要。"""
    if item.resident_id == me.id:
        raise HTTPException(400, "这是你自己发的")
    if item.status != "on":
        raise HTTPException(400, "卖家已经约好人了，看看别的吧" if item.status == "reserved" else "这件已经不在了")
    if len(note) > rules.WANT_NOTE_MAX:
        raise HTTPException(400, f"留言不超过 {rules.WANT_NOTE_MAX} 字")
    row = db.scalar(select(SwapWant).where(SwapWant.item_id == item.id, SwapWant.resident_id == me.id))
    fresh = row is None or row.status == "withdrawn"
    if row is None:
        row = SwapWant(item_id=item.id, resident_id=me.id)
        db.add(row)
    row.note, row.status, row.updated_at = note.strip(), "waiting", utcnow()
    if fresh:
        item.want_count += 1
        seller = db.get(Resident, item.resident_id)
        notify.send(
            db,
            biz="swap",
            title=f"有邻居想要你的「{item.title}」",
            body=note.strip() or "去看看是谁，选一个约时间自提",
            link=f"/s/swap/item/{item.id}",
            resident=seller,
        )
    db.commit()
    return row


def withdraw(db: Session, me: Resident, want_id: int) -> SwapWant:
    row = db.get(SwapWant, want_id)
    if row is None or row.resident_id != me.id:
        raise HTTPException(404, "没有这条想要")
    if row.status in ("waiting", "chosen"):
        item = db.get(SwapItem, row.item_id)
        if row.status == "chosen" and item.status == "reserved":
            item.status = "on"  # 被选中的人撤回：闲置回到在售，卖家可以再选
        item.want_count = max(item.want_count - 1, 0)
        row.status, row.updated_at = "withdrawn", utcnow()
        db.commit()
    return row


def choose(db: Session, item: SwapItem, want_id: int) -> SwapItem:
    """卖家选一个想要的人：闲置变「已约好」，被选的人收到站内信。之前选的人回到「等卖家选」。"""
    if item.status not in ("on", "reserved"):
        raise HTTPException(400, "这件已经出了或下架了")
    rows = wants_of(db, item)
    target = next((w for w in rows if w.id == want_id and w.status in ("waiting", "chosen")), None)
    if target is None:
        raise HTTPException(404, "没有这条想要，可能对方撤回了")
    for w in rows:
        if w.status == "chosen":
            w.status = "waiting"
    target.status, target.updated_at = "chosen", utcnow()
    item.status, item.updated_at = "reserved", utcnow()
    notify.send(
        db,
        biz="swap",
        title=f"卖家选了你：{item.title}",
        body="打开看卖家的联系方式，约个时间当面自提",
        link=f"/s/swap/item/{item.id}",
        resident=db.get(Resident, target.resident_id),
    )
    db.commit()
    return item


def release(db: Session, item: SwapItem) -> SwapItem:
    """换一个人：回到在售，被选的人回到「等卖家选」。"""
    if item.status != "reserved":
        raise HTTPException(400, "还没选人")
    for w in wants_of(db, item):
        if w.status == "chosen":
            w.status = "waiting"
    item.status, item.updated_at = "on", utcnow()
    db.commit()
    return item


def mark_sold(db: Session, item: SwapItem) -> SwapItem:
    if item.status not in ("on", "reserved"):
        raise HTTPException(400, "这件已经出了或下架了")
    for w in wants_of(db, item):
        if w.status == "waiting":
            w.status = "passed"
    item.status, item.sold_at, item.updated_at = "sold", utcnow(), utcnow()
    db.commit()
    return item


def take_off(db: Session, item: SwapItem) -> SwapItem:
    if item.status == "sold":
        raise HTTPException(400, "已经出了的不用下架")
    for w in wants_of(db, item):
        if w.status in ("waiting", "chosen"):
            w.status = "passed"
    item.status, item.updated_at = "off", utcnow()
    db.commit()
    return item


def photos_of(db: Session, item_ids: list[int]) -> dict[int, list[SwapPhoto]]:
    out: dict[int, list[SwapPhoto]] = {}
    if item_ids:
        for p in db.scalars(select(SwapPhoto).where(SwapPhoto.item_id.in_(item_ids)).order_by(SwapPhoto.sort)):
            out.setdefault(p.item_id, []).append(p)  # type: ignore[arg-type]
    return out
