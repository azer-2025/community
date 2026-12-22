"""接单赚钱转 JSON（D-124、D-140、D-144、D-149）。手艺人用邻里社区的昵称和「几栋几单元」显示，不露真名、门牌号和手机号。"""

from datetime import datetime

from sqlalchemy.orm import Session

from ..models.houses import Resident
from ..models.opc import OpcCourse, OpcPhoto, OpcStudio
from ..rules.opc import COURSE_MODES, FIELDS, SCOPES, STUDIO_STATUS
from ..services import community, opc, photos
from ..timeutil import cn_date, iso
from .community import person


def photo_out(p: OpcPhoto, links: dict[int, str]) -> dict:
    return {"id": p.id, "url": links[p.file_id], "thumb": links[p.thumb_id], "width": p.width, "height": p.height}


def photos_out(db: Session, rows: list[OpcPhoto]) -> list[dict]:
    links = photos.link_map(db, opc.SERVICE, [i for p in rows for i in (p.file_id, p.thumb_id)])
    return [photo_out(p, links) for p in rows]


def studios_out(db: Session, rows: list[OpcStudio], now: datetime, *, full: bool = False) -> list[dict]:
    """手艺人卡片；full 多给审核状态和原因、资质证书照片（自己看、后台看）。pinned = 社区推荐，居民端排前面、标「推荐」。

    D-149：avatar 本人照片（没传是 null，居民端用分类图标）、works 作品照片（按手艺人排的顺序）、years 从业年限、
    scopes 服务范围；证书照片邻居看不到，只给 cert：已上线且传了证书 = 社区运营看过证书，显示「已核验证书」。
    """
    people = community.profiles(db, [s.owner for s in rows])
    done = opc.done_counts(db, [s.resident_id for s in rows])
    pics = opc.photos_of(db, [s.id for s in rows])
    links = photos.link_map(
        db,
        opc.SERVICE,
        [i for ps in pics.values() for p in ps if full or p.kind != "cert" for i in (p.file_id, p.thumb_id)],
    )
    out = []
    for s in rows:
        mine = pics.get(s.id, [])
        avatar = next((p for p in mine if p.kind == "avatar"), None)
        certs = [p for p in mine if p.kind == "cert"]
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
            "avatar": photo_out(avatar, links) if avatar else None,
            "works": [photo_out(p, links) for p in mine if p.kind == "work"],
            "years": s.years,
            "scopes": s.scopes or [],
            "scope_names": [SCOPES[k] for k in s.scopes or [] if k in SCOPES],
            "cert": s.status == "approved" and bool(certs),
        }
        if full:
            item |= {
                "status": s.status,
                "status_name": STUDIO_STATUS.get(s.status, s.status),
                "reject_reason": s.reject_reason,
                "updated_at": iso(s.updated_at),
                "certs": [photo_out(p, links) for p in certs],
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
            "mode_name": COURSE_MODES.get(c.mode, c.mode),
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
