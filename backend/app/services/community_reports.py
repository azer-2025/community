"""举报与内容检查（D-258）

规则（B 方案）：闲置被 3 个人举报自动下架；达人只提醒物业，由人判断——手艺人靠这个吃饭，不能一条举报就没了。
发布前先过一遍词表（`rules.BANNED_WORDS`），命中就拦住。
"""

import logging

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..models.community import CommunityItem, CommunityPost, CommunityTalent, CommunityTargetReport
from ..models.houses import Resident
from ..models.staff import Staff
from ..rules import community as rules
from ..timeutil import iso, utcnow
from . import notify

log = logging.getLogger(__name__)


def check_text(*texts: str) -> None:
    """发布前查词表：命中就返回给居民看的一句话，不写「违规」这种词。"""
    blob = " ".join(t for t in texts if t)
    for word in rules.BANNED_WORDS:
        if word in blob:
            raise HTTPException(400, f"「{word}」这类内容不能发，改一改再来")


def _exists(db: Session, target_type: str, target_id: int) -> None:
    if target_type == "post":
        if db.get(CommunityPost, target_id) is None:
            raise HTTPException(404, "这帖子不在了")
        return
    if target_type == "item":
        if db.get(CommunityItem, target_id) is None:
            raise HTTPException(404, "这件东西不在了")
    elif target_type == "talent":
        if db.get(CommunityTalent, target_id) is None:
            raise HTTPException(404, "这个达人不在了")
    else:
        raise HTTPException(400, "举报对象不对")


def report(db: Session, me: Resident, *, target_type: str, target_id: int, reason: str) -> dict:
    if target_type not in rules.REPORT_TARGETS:
        raise HTTPException(400, "举报对象不对")
    if reason not in rules.REPORT_REASONS:
        raise HTTPException(400, "原因不对")
    _exists(db, target_type, target_id)
    dup = db.scalar(
        select(CommunityTargetReport).where(
            CommunityTargetReport.target_type == target_type,
            CommunityTargetReport.target_id == target_id,
            CommunityTargetReport.resident_id == me.id,
        )
    )
    if dup is not None:
        raise HTTPException(409, "你已经举报过了")
    db.add(CommunityTargetReport(target_type=target_type, target_id=target_id, resident_id=me.id, reason=reason))
    db.commit()

    count = db.scalar(
        select(func.count())
        .select_from(CommunityTargetReport)
        .where(CommunityTargetReport.target_type == target_type, CommunityTargetReport.target_id == target_id)
    )
    limit = rules.AUTO_HIDE_AFTER.get(target_type)
    auto_hidden = False
    if limit and count and count >= limit and target_type == "item":
        item = db.get(CommunityItem, target_id)
        if item is not None and item.status != "off":
            item.status = "off"
            db.commit()
            auto_hidden = True
    if target_type == "talent" or auto_hidden:
        _tell_manager(db, target_type, target_id, count or 0)
    return {"reported": True, "count": count, "auto_hidden": auto_hidden}


def _tell_manager(db: Session, target_type: str, target_id: int, count: int) -> None:
    """给物业管家发站内信（达人只提醒，不动状态）。"""
    try:
        staff = db.scalar(select(Staff).where(Staff.role == "manager", Staff.active.is_(True)))
        if staff is None:
            return
        name = rules.REPORT_TARGETS.get(target_type, target_type)
        notify.send(
            db,
            biz="community",
            title=f"{name}被举报 {count} 次",
            body=f"{name} #{target_id} 收到 {count} 次举报，去后台看看怎么处理。",
            staff=staff,
        )
        db.commit()
    except Exception:  # noqa: BLE001 - 通知失败不影响举报
        log.warning("举报通知没发出去：%s#%s", target_type, target_id)


def list_reports(db: Session) -> list[dict]:
    rows = list(db.scalars(select(CommunityTargetReport).order_by(CommunityTargetReport.id.desc()).limit(200)))
    grouped: dict[tuple[str, int], list[CommunityTargetReport]] = {}
    for row in rows:
        grouped.setdefault((row.target_type, row.target_id), []).append(row)
    out = []
    for (target_type, target_id), items in grouped.items():
        title = ""
        status = ""
        if target_type == "item":
            item = db.get(CommunityItem, target_id)
            title = item.title if item else "（已删除）"
            status = item.status if item else ""
        elif target_type == "post":
            post = db.get(CommunityPost, target_id)
            title = (post.title if post else "") or "（已删除）"
            status = (post.hidden if post else "") or "ok"
        else:
            talent = db.get(CommunityTalent, target_id)
            title = " / ".join(talent.skills or []) if talent else "（已删除）"
            status = talent.status if talent else ""
        reasons = [rules.REPORT_REASONS.get(r.reason, r.reason) for r in items]
        out.append(
            {
                "target_type": target_type,
                "target_id": target_id,
                "title": title,
                "status": status,
                "count": len(items),
                "reasons": reasons,
                "latest_at": iso(items[0].created_at),
            }
        )
    return out


def handle(db: Session, *, target_type: str, target_id: int, hide: bool) -> dict:
    """后台处理：下架或恢复。达人被举报后由人决定。"""
    if target_type == "item":
        row = db.get(CommunityItem, target_id)
        if row is None:
            raise HTTPException(404, "这件东西不在了")
        row.status = "off" if hide else "pending"
    elif target_type == "talent":
        row = db.get(CommunityTalent, target_id)
        if row is None:
            raise HTTPException(404, "这个达人不在了")
        from ..models.opc import OpcStudio

        row.status = "off" if hide else "pending"
        studio = db.scalar(select(OpcStudio).where(OpcStudio.source_talent == row.id))
        if studio:
            studio.status = "rejected" if hide else "pending"
    else:
        raise HTTPException(400, "对象不对")
    db.commit()
    return {"ok": True, "hidden": hide, "at": iso(utcnow())}
