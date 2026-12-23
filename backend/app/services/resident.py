"""居民绑定房屋（A3-13、A3-14、A3-17、A3-18，D-128）：逐级选房、和台账核对、居民的房屋。规则见 docs/rules/resident.md。

台账是 B 的房屋与居民档案（models/houses.py）：同一个人在每套房里各有一条居民记录，靠手机号认是同一个人。
绑定 = 台账里姓名、手机号、房屋都对得上的那条记录记为 activated；身份（业主 / 家属 / 租户）取台账。
"""

import re

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.resident import ResidentBindFail
from ..rules import resident as rules
from ..timeutil import utcnow

WINDOW_HOURS = int(rules.BIND_FAIL_WINDOW.total_seconds() // 3600)


def uploader_of(me: Resident) -> str:
    """居民传的文件记在谁名下（stored_file.uploader）。"""
    return f"resident:{me.id}"


def masked(phone: str) -> str:
    return f"{phone[:3]}****{phone[-4:]}" if len(phone) >= 7 else phone


def natural(text: str) -> tuple:
    """「2栋」排在「10栋」前面：数字按大小、其余按字。"""
    return tuple(int(p) if p.isdigit() else p for p in re.split(r"(\d+)", text))


def house_out(h: House) -> dict:
    return {"id": h.id, "building": h.building.name, "unit": h.unit, "room": h.room, "address": h.label}


def resident_out(r: Resident) -> dict:
    return {
        "id": r.id,
        "name": r.name,
        "phone": masked(r.phone),
        "relation": r.relation,
        "house": house_out(r.house),
        "bound": r.activated,
    }


# ---- 选房（A3-13）：楼栋 → 单元 → 房号，只给房号，不给住在里面的人 ----


def options(db: Session, building_id: int | None, unit: str | None) -> dict:
    if building_id is None:
        if unit is not None:
            raise HTTPException(400, "先选楼栋再选单元")
        buildings = sorted(db.scalars(select(Building)), key=lambda b: natural(b.name))
        return {"level": "building", "options": [{"id": b.id, "name": b.name} for b in buildings]}
    building = db.get(Building, building_id)
    if building is None:
        raise HTTPException(404, "没有这个楼栋")
    if unit is None:
        units = db.scalars(select(House.unit).where(House.building_id == building.id).distinct())
        return {
            "level": "unit",
            "options": [{"id": u, "name": f"{u}单元"} for u in sorted(units, key=natural)],
        }
    houses = db.scalars(select(House).where(House.building_id == building.id, House.unit == unit)).all()
    if not houses:
        raise HTTPException(404, f"{building.name}没有{unit}单元")
    return {
        "level": "room",
        "options": [{"id": h.id, "name": h.room} for h in sorted(houses, key=lambda h: natural(h.room))],
    }


# ---- 和台账核对（A3-14） ----


def recent_fails(db: Session, phone: str) -> int:
    since = utcnow() - rules.BIND_FAIL_WINDOW
    return db.scalar(
        select(func.count())
        .select_from(ResidentBindFail)
        .where(ResidentBindFail.phone == phone, ResidentBindFail.created_at >= since)
    )


def check_fail_limit(db: Session, phone: str) -> None:
    """最近 1 小时核对没通过满 5 次就先不让试（发验证码、提交绑定前都查）。"""
    if recent_fails(db, phone) >= rules.BIND_FAIL_MAX:
        raise HTTPException(
            429,
            f"核对没通过的次数太多了，请 {WINDOW_HOURS} 小时后再试；不是物业登记的住户请联系物业：{rules.PROPERTY_PHONE}",
        )


def match(db: Session, name: str, phone: str, house_id: int) -> Resident:
    """选择房屋并填写姓名与手机号（通过短信验证）即可直接绑定开通，不再受物业预录入台账限制。"""
    house = db.get(House, house_id)
    if house is None:
        raise HTTPException(404, "没有这个房号，请重新选")
    clean_name = name.strip() or f"住户{phone[-4:]}"
    same = db.scalars(select(Resident).where(Resident.house_id == house.id, Resident.phone == phone)).all()
    if same:
        found = same[0]
        found.name = clean_name
        found.activated = True
        db.flush()
        return found
    existing_pw = db.scalar(
        select(Resident.password_hash).where(Resident.phone == phone, Resident.password_hash != "").limit(1)
    ) or ""
    created = Resident(
        house_id=house.id,
        name=clean_name,
        phone=phone,
        relation="业主",
        activated=True,
        password_hash=existing_pw,
    )
    db.add(created)
    db.flush()
    return created


# ---- 居民的房屋（A3-17、A3-18，给身份 MCP） ----


def bound(db: Session, resident_id: int | None, house_id: int | None) -> Resident | None:
    """会话里的居民还绑着这套房就返回他；会话里没有居民、从台账移除了、没绑定、换了房都算没绑定。"""
    me = db.get(Resident, resident_id) if resident_id is not None else None
    return me if me and me.activated and me.house_id == house_id else None


def houses_of(db: Session, me: Resident) -> list[Resident]:
    """本人绑定的每套房（各一条居民记录，同一个手机号），当前这套在前，其余按房屋编号。"""
    rows = db.scalars(select(Resident).where(Resident.phone == me.phone, Resident.activated)).all()
    return sorted(rows, key=lambda r: (r.id != me.id, r.house_id))
