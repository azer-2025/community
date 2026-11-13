"""服务分发：按端（居民端 / 商户端）+ 小区开关每项服务（会议结论第五节第 2 条）。中台从开放接口 /api/open/menu 现取。"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import menu, rules
from ..db import get_db
from ..deps import audit, module
from ..models import Community, User
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/menu", tags=["服务分发"])


def _community(db: Session, cid: int) -> Community:
    c = db.get(Community, cid)
    if not c:
        raise HTTPException(404, "没有这个小区")
    return c


@router.get("")
def overview(_: User = Depends(module("products")), db: Session = Depends(get_db)):
    """目录（分类、能下发到哪些端）+ 每个小区每个端关了几项"""
    comms = []
    for c in db.scalars(select(Community).order_by(Community.id)):
        off = {app: sum(not i["on"] for i in menu.menu(db, c, app)) for app in rules.MENU_APPS}
        comms.append({"id": c.id, "name": c.name, "active": c.active, "off": off})
    return {
        "apps": rules.MENU_APPS,
        "categories": [{"name": k, "family": v} for k, v in rules.MENU_CATEGORIES.items()],
        "services": [
            {"key": k, "name": n, "category": cat, "family": rules.MENU_CATEGORIES[cat], "apps": list(apps)}
            for k, (n, cat, apps) in rules.MENU_SERVICES.items()
        ],
        "communities": comms,
    }


@router.get("/{cid}")
def community_menu(
    cid: int, app: str = "resident", _: User = Depends(module("products")), db: Session = Depends(get_db)
):
    """这个小区、这个端的每项服务：开没开、最后谁什么时候改的"""
    c = _community(db, cid)
    menu.check_app(app)
    have = menu.switches(db, c, app)
    items = []
    for i in menu.menu(db, c, app):
        row = have.get(i["key"])
        edited = row and row.updated_by
        items.append(
            {
                **i,
                "updated_at": iso(row.updated_at) if edited else None,
                "updated_by": row.editor.name if edited and row.editor else None,
            }
        )
    return {"community": c.name, "app": app, "items": items}


class SwitchIn(BaseModel):
    app: str
    keys: list[str] = Field(min_length=1, max_length=len(rules.MENU_SERVICES))
    on: bool


@router.put("/{cid}")
def set_switch(
    cid: int, body: SwitchIn, user: User = Depends(module("products", write=True)), db: Session = Depends(get_db)
):
    """开 / 关一项或一批服务（一类整体开关时一次传多个），每项改动记一条审计"""
    c = _community(db, cid)
    for key in body.keys:
        menu.check_target(body.app, key)  # 先全部校验，有一项不行整批不改
    now = utcnow()
    changed = []
    for key in dict.fromkeys(body.keys):
        if menu.set_on(db, c, body.app, key, body.on, user, now):
            changed.append(key)
            name = rules.MENU_SERVICES[key][0]
            audit(
                db,
                user,
                "products",
                "下发服务" if body.on else "停发服务",
                f"{c.name} · {rules.MENU_APPS[body.app]} · {name}",
            )
    db.commit()
    return {"changed": changed}
