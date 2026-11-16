"""接单赚钱转 JSON（D-124、D-140、D-144）。手艺人用邻里社区的昵称和「几栋几单元」显示，不露真名、门牌号和手机号。"""

from datetime import datetime

from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.opc import OpcCourse, OpcStudio
from ..rules.opc import COURSE_MODES, FIELDS, STUDIO_STATUS
from ..services import community, opc
from ..timeutil import cn_date, iso
from .community import person


def studios_out(db: Session, rows: list[OpcStudio], now: datetime, *, full: bool = False) -> list[dict]:
    """手艺人卡片；full 多给审核状态和原因（自己看、后台看）。pinned = 社区推荐，居民端排前面、标「推荐」。"""
    people = community.profiles(db, [s.owner for s in rows])
    done = opc.done_counts(db, [s.resident_id for s in rows])
    out = []
    for s in rows:
        item = {
            "id": s.id,
            "name": s.name,
            "field": s.field,
            "field_name": FIELDS.get(s.field, FIELDS["other"]),
            "intro": s.intro,
            "available": s.available,
            "services": s.services,
            "tags": s.tags,
            "owner": person(s.owner, people[s.resident_id]),
            "done": done.get(s.resident_id, 0),
            "pinned": s.pinned_at is not None,
            # 上线第几天（按北京时间的日历天，上线当天算第 1 天）
            "days": (cn_date(now) - cn_date(s.approved_at)).days + 1 if s.approved_at else 0,
        }
        if full:
            item |= {
                "status": s.status,
                "status_name": STUDIO_STATUS[s.status],
                "reject_reason": s.reject_reason,
                "updated_at": iso(s.updated_at),
            }
        out.append(item)
    return out


def courses_out(db: Session, rows: list[OpcCourse], me: Resident, now: datetime, *, full: bool = False) -> list[dict]:
    """技能培训的课；full 多给简介和每节课讲什么（详情页）。left 还剩几个名额，mine 我报了没有。"""
    counts = opc.enrolled_counts(db, [c.id for c in rows])
    mine = opc.my_courses(db, me)
    out = []
    for c in rows:
        enrolled = counts.get(c.id, 0)
        item = {
            "id": c.id,
            "title": c.title,
            "field": c.field,
            "field_name": FIELDS.get(c.field, FIELDS["other"]),
            "teacher": c.teacher,
            "teacher_intro": c.teacher_intro,
            "price": c.price_fen / 100,
            "free": c.price_fen == 0,
            "seats": c.seats,
            "enrolled": enrolled,
            "left": max(c.seats - enrolled, 0),
            "mode": c.mode,
            "mode_name": COURSE_MODES[c.mode],
            "place": c.place,
            "lesson_count": len(c.lessons),
            "starts_at": iso(c.starts_at),
            "mine": c.id in mine,
            "closed": opc.enroll_closed(c, now),
            "can_cancel": opc.can_cancel(c, now),
        }
        if full:
            item |= {"intro": c.intro, "lessons": c.lessons}
        out.append(item)
    return out
