"""快递驿站（B）：运单号整理、按手机尾号查住户（docs/rules/parcels.md）。"""

import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import House, Resident


def normalize_tracking(raw: str) -> str:
    """扫码枪、手输的运单号统一成一个样子：去掉空格和横线，字母转大写。"""
    return re.sub(r"[\s\-]", "", raw).upper()


def match_houses(db: Session, tail: str) -> list[tuple[House, list[Resident]]]:
    """居民档案里手机号以这个尾号结尾的住户，按房屋排；一户里对上几个人都列出来。"""
    residents = db.scalars(
        select(Resident).where(Resident.phone.like(f"%{tail}")).order_by(Resident.house_id, Resident.id)
    ).all()
    houses: dict[int, tuple[House, list[Resident]]] = {}
    for r in residents:
        houses.setdefault(r.house_id, (r.house, []))[1].append(r)
    return list(houses.values())
