"""老人档案给其他服务用的接口（B，D-208）：用药（D-108）、问诊（D-102）按居民找老人档案、家属联系人，判断授权家属。

老人档案靠 elder.resident_id 关联老人自己在居民档案里的记录。授权家属 = 老人签了授权书，且对方手机号是档案里登记的家属联系人之一；
同户成员不用另外授权，那是 services/household.py（D-109）的事，这里不管。
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.elders import Elder, FamilyContact
from ..models.houses import Resident


def elder_of(db: Session, resident_id: int) -> Elder | None:
    """这位居民自己的老人档案；不是建了档案的老人返回 None。"""
    return db.scalar(select(Elder).where(Elder.resident_id == resident_id))


def family_contacts(db: Session, resident_id: int) -> list[FamilyContact]:
    """按老人查登记的家属联系人（危急、漏吃药时通知用），按档案里的先后；没有老人档案返回空列表，调用方改通知同户成员。"""
    elder = elder_of(db, resident_id)
    return list(elder.contacts) if elder else []


def _authorized(elder: Elder, family: Resident) -> bool:
    return elder.consent_at is not None and family.phone in {c.phone for c in elder.contacts}


def is_authorized_family(db: Session, elder_resident_id: int, family_resident_id: int) -> bool:
    """family 是不是这位老人的授权家属：老人有档案、签了授权书，family 的手机号是登记的家属联系人之一。"""
    elder = elder_of(db, elder_resident_id)
    family = db.get(Resident, family_resident_id)
    return bool(elder and family and _authorized(elder, family))


def authorized_elders(db: Session, family_resident_id: int) -> list[Resident]:
    """这位居民作为授权家属能照看的老人（老人自己的居民记录），给「家属查看」列出可选的老人。"""
    family = db.get(Resident, family_resident_id)
    if not family:
        return []
    elders = db.scalars(
        select(Elder)
        .join(FamilyContact, FamilyContact.elder_id == Elder.id)
        .where(FamilyContact.phone == family.phone, Elder.resident_id.is_not(None), Elder.consent_at.is_not(None))
        .order_by(Elder.id)
        .distinct()
    ).all()
    return [e.resident for e in elders]
