"""邻里闲置（A，D-132）：居民端接口，用居民会话令牌。规则见 docs/rules/swap.md。

拍照（居民端统一拍照组件，POST /api/resident/uploads）→ `POST /api/swap/recognize` 识图估价（十几秒，返回草稿和转存好的照片）
→ 居民改好 `POST /api/swap/items` 发布；社区闲置列表、详情、我想要、卖家选人 / 换人 / 标记已出 / 下架；我发布的、我想要的。
"""

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.swap import SwapItem, SwapWant
from ..rules import swap as rules
from ..serial.swap import AI_LABEL, PRICE_HINT, item_brief, want_out
from ..services import swap as svc

router = APIRouter(prefix="/api/swap", tags=["邻里闲置"])
PAGE = 20


@router.get("/meta")
def meta():
    """分类、成色、限制、违禁类别：发布页、筛选用。"""
    return {
        "categories": rules.CATEGORIES,
        "conditions": rules.CONDITIONS,
        "limits": {
            "photos_min": rules.PHOTOS_MIN,
            "photos_max": rules.PHOTOS_MAX,
            "title": rules.TITLE_MAX,
            "description": rules.DESC_MAX,
            "pickup": rules.PICKUP_MAX,
            "price_max": rules.PRICE_MAX_YUAN,
            "note": rules.WANT_NOTE_MAX,
        },
        "banned": list(rules.BANNED),
        "pay": rules.PAY,
    }


class RecognizeIn(BaseModel):
    file_ids: list[int] = Field(description="POST /api/resident/uploads 传好的照片，1～6 张，第一张当封面")


@router.post("/recognize")
def recognize(body: RecognizeIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """转存照片、识图估价。返回转存好的照片（发布时带 photo_ids）和草稿；识图出错时照片照样返回，草稿是空的，居民手动填。"""
    rows = svc.take_photos(db, me, body.file_ids)
    db.commit()
    photos = svc.photo_links(db, rows)
    try:
        with new_http() as http:
            draft = svc.recognize(http, db, rows)
        error = ""
    except HTTPException as e:
        draft, error = None, str(e.detail)
    db.commit()
    return {"photos": photos, "draft": draft, "error": error, "label": AI_LABEL, "price_hint": PRICE_HINT}


class ItemIn(BaseModel):
    photo_ids: list[int]
    title: str = Field(max_length=200)
    description: str = Field("", max_length=2000)
    category: str
    condition: str
    price: float = Field(ge=0, description="元；0 是免费送")
    pickup: str = Field("", max_length=200)
    ai: dict | None = Field(None, description="识别返回的 draft 原样带回，留着对照")


def _brief(db: Session, items: list[SwapItem]) -> list[dict]:
    covers = svc.photos_of(db, [i.id for i in items])
    out = []
    for item in items:
        first = covers.get(item.id, [])[:1]
        out.append(
            item_brief(item, svc.photo_links(db, first)[0] if first else None, db.get(Resident, item.resident_id))
        )
    return out


def _detail(db: Session, item: SwapItem, me: Resident) -> dict:
    seller = db.get(Resident, item.resident_id)
    rows = svc.wants_of(db, item)
    mine = item.resident_id == me.id
    my_want = next((w for w in rows if w.resident_id == me.id), None)
    chosen_me = my_want is not None and my_want.status == "chosen"
    out = item_brief(item, None, seller)
    out.update(
        {
            "description": item.description,
            "condition": item.condition,
            "pickup": item.pickup,
            "photos": svc.photo_links(db, svc.photos_of(db, [item.id]).get(item.id, [])),
            "mine": mine,
            "ai_assisted": bool(item.ai),
            "seller_phone": seller.phone if chosen_me else None,
            "my_want": want_out(my_want, me, False) if my_want else None,
            "wants": [
                want_out(w, db.get(Resident, w.resident_id), w.status == "chosen")
                for w in rows
                if w.status != "withdrawn"
            ]
            if mine
            else None,
            "pay": rules.PAY,
        }
    )
    return out


@router.post("/items")
def create_item(body: ItemIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """发布。违禁物品、字数、标价不合规返回 400 和原因。"""
    item = svc.publish(
        db,
        me,
        body.photo_ids,
        title=body.title,
        description=body.description,
        category=body.category,
        condition=body.condition,
        price_yuan=body.price,
        pickup=body.pickup,
        ai=body.ai,
    )
    return _detail(db, item, me)


@router.get("/items")
def list_items(
    category: str = Query("", description="只看这个分类"),
    free: bool = Query(False, description="只看免费送的"),
    q: str = Query("", max_length=30, description="标题里搜"),
    before: int | None = Query(None, description="翻页：上一页最后一件的 id"),
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """社区闲置：在售、已约好的，新的在前。"""
    query = select(SwapItem).where(SwapItem.status.in_(rules.LISTED))
    if category:
        query = query.where(SwapItem.category == category)
    if free:
        query = query.where(SwapItem.price_fen == 0)
    if q.strip():
        query = query.where(SwapItem.title.contains(q.strip()))
    if before:
        query = query.where(SwapItem.id < before)
    items = list(db.scalars(query.order_by(SwapItem.id.desc()).limit(PAGE + 1)))
    more = len(items) > PAGE
    items = items[:PAGE]
    return {"items": _brief(db, items), "next": items[-1].id if more else None}


@router.get("/items/{item_id}")
def get_item(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """详情。卖家看得到想要的人；想要的人看到自己的留言，被选上了能看到卖家手机号。"""
    item = svc.item_of(db, item_id)
    if not svc.visible(item, me):
        raise HTTPException(404, "没有这件闲置")
    return _detail(db, item, me)


class ItemPatch(BaseModel):
    title: str | None = Field(None, max_length=200)
    description: str | None = Field(None, max_length=2000)
    category: str | None = None
    condition: str | None = None
    price: float | None = Field(None, ge=0)
    pickup: str | None = Field(None, max_length=200)


@router.patch("/items/{item_id}")
def edit_item(item_id: int, body: ItemPatch, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = svc.own_item(db, me, item_id)
    fields = body.model_dump(exclude={"price"})
    fields["price_yuan"] = body.price
    svc.update(db, item, **fields)
    return _detail(db, item, me)


class WantIn(BaseModel):
    note: str = Field("", max_length=500, description="留言，可以写方便自提的时间")


@router.post("/items/{item_id}/wants")
def add_want(item_id: int, body: WantIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我想要：给卖家发站内信。"""
    item = svc.item_of(db, item_id)
    if not svc.visible(item, me):
        raise HTTPException(404, "没有这件闲置")
    svc.want(db, me, item, body.note)
    return _detail(db, item, me)


class ChooseIn(BaseModel):
    want_id: int


@router.post("/items/{item_id}/choose")
def choose(item_id: int, body: ChooseIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """卖家选一个想要的人约自提。"""
    item = svc.choose(db, svc.own_item(db, me, item_id), body.want_id)
    return _detail(db, item, me)


@router.post("/items/{item_id}/release")
def release(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """换一个人：回到在售。"""
    item = svc.release(db, svc.own_item(db, me, item_id))
    return _detail(db, item, me)


@router.post("/items/{item_id}/sold")
def sold(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = svc.mark_sold(db, svc.own_item(db, me, item_id))
    return _detail(db, item, me)


@router.post("/items/{item_id}/off")
def off(item_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    item = svc.take_off(db, svc.own_item(db, me, item_id))
    return _detail(db, item, me)


@router.get("/mine")
def mine(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我发布的：全部状态，新的在前。"""
    items = list(db.scalars(select(SwapItem).where(SwapItem.resident_id == me.id).order_by(SwapItem.id.desc())))
    return {"items": _brief(db, items)}


@router.get("/wants")
def my_wants(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我想要的：带上那件闲置，没撤回的在前。"""
    rows = list(
        db.scalars(
            select(SwapWant)
            .where(SwapWant.resident_id == me.id, SwapWant.status != "withdrawn")
            .order_by(SwapWant.id.desc())
        )
    )
    items = {i["id"]: i for i in _brief(db, [db.get(SwapItem, w.item_id) for w in rows])}
    return {"items": [{**want_out(w, me, False), "item": items[w.item_id]} for w in rows]}


@router.delete("/wants/{want_id}")
def withdraw(want_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """撤回我想要。被选上了再撤回，闲置回到在售。"""
    w = svc.withdraw(db, me, want_id)
    return want_out(w, me, False)
