"""同户成员（D-109，A：居民身份与绑定）：按同户共享、通知的服务都用这里的定义，不在各服务里各写一套。

一套房的绑定人按台账身份分两个住户组：业主和家属是「业主组」，租户是「租户组」（租客的同住人在台账里登记为租户）。
同一套房、同一住户组、在居民端登录绑定过（activated）的人互为同户成员；业主组和租户组互相不算同户。
物业在台账里移除一个人，他的居民记录就没了，令牌随即失效（deps.current_resident），看不到这一户的任何东西。
"""

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Resident

OWNER, TENANT = "owner", "tenant"
GROUP_OF_RELATION = {"业主": OWNER, "家属": OWNER, "租户": TENANT}
GROUP_NAMES = {OWNER: "业主组", TENANT: "租户组"}


def group_of(resident: Resident) -> str:
    """居民所在的住户组。台账里的关系不在上表时直接报错：新加了关系要先定它算哪一组。"""
    return GROUP_OF_RELATION[resident.relation]


def members(db: Session, resident: Resident) -> list[Resident]:
    """和这位居民同户的全部成员（含本人），按居民编号排。"""
    group = group_of(resident)
    same_house = db.scalars(
        select(Resident).where(Resident.house_id == resident.house_id, Resident.activated).order_by(Resident.id)
    )
    return [r for r in same_house if group_of(r) == group]
