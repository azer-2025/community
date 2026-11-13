"""服务分发（会议结论第五节第 2 条）：运营按端、按小区开关每项服务，各端只显示开着的服务入口。

目录、分类、能下发到哪些端都在 rules.MENU_*；没配置过的服务算开着。家庭类服务只能下发到居民端。
"""

from datetime import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import rules
from .fulfil import FlowError
from .models import Community, MenuSwitch, User


def check_app(app: str) -> None:
    if app not in rules.MENU_APPS:
        raise FlowError(f"不认识的端：{app}，只有 {'、'.join(rules.MENU_APPS)}")


def services_of(app: str) -> list[str]:
    """能下发到这个端的服务，按目录顺序"""
    return [k for k, (_, _, apps) in rules.MENU_SERVICES.items() if app in apps]


def check_target(app: str, key: str) -> None:
    """这项服务能不能下发到这个端：家庭类只能下发到居民端"""
    check_app(app)
    if key not in rules.MENU_SERVICES:
        raise FlowError(f"服务目录里没有 {key}")
    name, category, apps = rules.MENU_SERVICES[key]
    if app not in apps:
        if rules.MENU_CATEGORIES[category]:
            raise FlowError(f"{name}是家庭类服务，只能下发到居民端")
        raise FlowError(f"{name}只能下发到{'、'.join(rules.MENU_APPS[a] for a in apps)}")


def switches(db: Session, c: Community, app: str) -> dict[str, MenuSwitch]:
    rows = db.scalars(select(MenuSwitch).where(MenuSwitch.community_id == c.id, MenuSwitch.app == app))
    return {r.key: r for r in rows}


def menu(db: Session, c: Community, app: str) -> list[dict]:
    """这个小区、这个端的全部服务和开关（没配置过的算开着）"""
    check_app(app)
    have = switches(db, c, app)
    return [{"key": k, "on": have[k].on if k in have else True} for k in services_of(app)]


def set_on(db: Session, c: Community, app: str, key: str, on: bool, user: User | None, now: datetime) -> bool:
    """改开关，返回有没有变化；审计由调用方记"""
    check_target(app, key)
    row = switches(db, c, app).get(key)
    if row and row.on == on:
        return False
    if not row:
        if on:
            return False  # 没配置过本来就开着
        row = MenuSwitch(community_id=c.id, app=app, key=key)
        db.add(row)
    row.on, row.updated_by, row.updated_at = on, user.id if user else None, now
    return True


def seed_defaults(db: Session, c: Community, now: datetime) -> None:
    """演示数据：给小区每个端每项服务写一行「开着」"""
    for app in rules.MENU_APPS:
        for key in services_of(app):
            db.add(MenuSwitch(community_id=c.id, app=app, key=key, on=True, updated_at=now))
