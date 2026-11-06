"""联调数据（A2-08）：固定的户、居民、老人、师傅、企业，给居民端、师傅端、企业端、智能体和 MCP 联调用。

和演示数据分开：
- 演示数据（`app/seed/`）是随机生成的一整栋楼，用来看页面效果，编号和手机号每次建库都可能不同；
- 联调数据写死在 `data.toml`，编号从 `FIRST_ID`（900001）起、楼栋叫「联调楼」，重置多少次编号和手机号都不变，
  联调时可以直接说「用 900001 号居民张联调登录」。

一条命令重置（只在 DEV_MODE=1 的本地和测试服务器上能跑）：

    cd backend
    python -m app.fixtures

重置 = 先删掉全部联调数据和引用它们的记录（工单、告警、审计、会话等，按外键找），再按 data.toml 重建。
演示数据不受影响。
"""

import tomllib
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

from sqlalchemy import Table, delete, select
from sqlalchemy.orm import Session

from ..config import DEV_MODE
from ..db import Base
from ..models.audit import IdempotencyRecord
from ..models.elders import Elder, FamilyContact
from ..models.enterprise import Department, Enterprise, Member
from ..models.houses import Building, House, Resident
from ..models.workers import Worker
from ..seed import seed_if_empty
from ..timeutil import cn_today, utcnow

DATA = Path(__file__).with_name("data.toml")
FIRST_ID = 900001  # 编号不小于它的户、居民、老人、师傅、企业、企业成员都是联调数据


@dataclass(frozen=True)
class Summary:
    houses: int
    residents: int
    elders: int
    workers: int
    enterprises: int
    members: int
    removed: int  # 删掉的旧记录数（含引用它们的工单、审计等）


def load_data(path: Path = DATA) -> dict[str, Any]:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    ids = [
        *(h["id"] for h in data["houses"]),
        *(r["id"] for h in data["houses"] for r in h["residents"]),
        *(e["id"] for e in data["elders"]),
        *(w["id"] for w in data["workers"]),
        *(e["id"] for e in data["enterprises"]),
        *(m["id"] for e in data["enterprises"] for m in e["members"]),
    ]
    low = [i for i in ids if i < FIRST_ID]
    if low:
        raise ValueError(f"联调数据的编号要从 {FIRST_ID} 起，免得和演示数据、真实数据撞号：{low}")
    return data


def _delete(db: Session, table: Table, column, ids: list[Any]) -> int:
    """删掉 table 里 column 在 ids 中的行，先递归删掉经外键引用这些行的记录。返回删掉的行数。"""
    if not ids:
        return 0
    pks = list(table.primary_key.columns)
    if len(pks) > 1:
        # 联结表（如照片里有谁 album_photo_person）用联合主键，外键只能引用单列，没有表能引用它：直接删
        return db.execute(delete(table).where(column.in_(ids))).rowcount
    [pk] = pks
    keys = db.scalars(select(pk).where(column.in_(ids))).all()
    if not keys:
        return 0
    removed = 0
    for child in Base.metadata.sorted_tables:
        for fk in child.foreign_keys:
            if fk.column is pk:
                removed += _delete(db, child, fk.parent, keys)
    db.execute(delete(table).where(pk.in_(keys)))
    return removed + len(keys)


def clear(db: Session, building: str) -> int:
    """删掉全部联调数据和引用它们的记录。按编号范围和楼栋名认，data.toml 里删掉的条目也会一起清掉。"""
    resident_ids = db.scalars(select(Resident.id).where(Resident.id >= FIRST_ID)).all()
    # 幂等键按居民编号存、没有外键：不删的话，重建后同一个编号的居民会拿到上一轮的调用结果
    removed = db.execute(delete(IdempotencyRecord).where(IdempotencyRecord.resident_id.in_(resident_ids))).rowcount
    for model in (Elder, Resident, House, Worker, Member, Enterprise):
        table = model.__table__
        removed += _delete(db, table, table.c.id, db.scalars(select(model.id).where(model.id >= FIRST_ID)).all())
    removed += _delete(db, Building.__table__, Building.__table__.c.name, [building])
    return removed


def build(db: Session, data: dict[str, Any]) -> None:
    building = Building(name=data["building"])
    db.add(building)
    for h in data["houses"]:
        house = House(id=h["id"], building=building, unit=h["unit"], room=h["room"], area=h["area"])
        house.residents = [Resident(**r) for r in h["residents"]]
        db.add(house)
    db.flush()
    now = utcnow()
    for e in data["elders"]:
        fields = {k: v for k, v in e.items() if k not in ("house", "consent", "contacts")}
        elder = Elder(
            **fields,
            house_id=e["house"],
            consent_at=now - timedelta(days=7) if e["consent"] else None,
            last_checkin=cn_today(),
        )
        elder.contacts = [FamilyContact(**c, priority=i + 1) for i, c in enumerate(e["contacts"])]
        db.add(elder)
    db.add_all(Worker(**w) for w in data["workers"])
    build_enterprises(db, data)


def build_enterprises(db: Session, data: dict[str, Any]) -> None:
    for e in data["enterprises"]:
        fields = {k: v for k, v in e.items() if k not in ("departments", "members")}
        enterprise = Enterprise(**fields)
        departments = {name: Department(name=name) for name in e["departments"]}
        db.add(enterprise)
        db.flush()
        for d in departments.values():
            d.enterprise_id = enterprise.id
        db.add_all(departments.values())
        for m in e["members"]:
            member = {k: v for k, v in m.items() if k != "department"}
            dept = departments[m["department"]] if "department" in m else None
            db.add(Member(**member, enterprise_id=enterprise.id, department=dept))


def reset(db: Session, path: Path = DATA) -> Summary:
    """删掉旧的联调数据、按 data.toml 重建，一个事务里做完。"""
    if not DEV_MODE:
        raise RuntimeError("联调数据只用于本地和测试服务器（DEV_MODE=1），正式环境不能重置")
    data = load_data(path)
    seed_if_empty(db)  # 空库先灌演示数据：演示数据会从全部房屋里随机挑，先有联调楼的话会混进去
    removed = clear(db, data["building"])
    build(db, data)
    db.commit()
    return Summary(
        houses=len(data["houses"]),
        residents=sum(len(h["residents"]) for h in data["houses"]),
        elders=len(data["elders"]),
        workers=len(data["workers"]),
        enterprises=len(data["enterprises"]),
        members=sum(len(e["members"]) for e in data["enterprises"]),
        removed=removed,
    )
