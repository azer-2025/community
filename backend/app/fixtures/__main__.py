"""python -m app.fixtures：重置联调数据，并打印联调用的户、居民、老人、师傅、企业成员。"""

from sqlalchemy import select

from ..db import SessionLocal
from ..models.elders import Elder
from ..models.enterprise import Member
from ..models.houses import House, Resident
from ..models.workers import Worker
from ..rules.enterprise import ROLES
from . import FIRST_ID, reset


def main() -> None:
    with SessionLocal() as db:
        s = reset(db)
        print(
            f"联调数据已重置：{s.houses} 户、{s.residents} 位居民、{s.elders} 位老人、{s.workers} 位师傅、{s.enterprises} 家企业 {s.members} 位成员（删掉旧记录 {s.removed} 条）"
        )
        print("\n居民（编号 姓名 手机号 房屋 关系 是否已绑定）")
        for r in db.scalars(select(Resident).where(Resident.id >= FIRST_ID).order_by(Resident.id)):
            print(f"  {r.id} {r.name} {r.phone} {r.house.label} {r.relation} {'已绑定' if r.activated else '未绑定'}")
        empty = [
            h.label for h in db.scalars(select(House).where(House.id >= FIRST_ID).order_by(House.id)) if not h.residents
        ]
        if empty:
            print(f"  空房：{'、'.join(empty)}")
        print("\n老人（编号 姓名 房屋 独居 授权书 健康信息 第一联系人）")
        for e in db.scalars(select(Elder).where(Elder.id >= FIRST_ID).order_by(Elder.id)):
            first = min(e.contacts, key=lambda c: c.priority)
            print(
                f"  {e.id} {e.name} {e.house.label} {'独居' if e.lives_alone else '非独居'} "
                f"{'已签' if e.consent_at else '未签'} {'已同意' if e.health_consent else '未同意'} "
                f"{first.name}（{first.relation}）{first.phone}"
            )
        print("\n师傅（编号 姓名 手机号 技能 是否在岗）")
        for w in db.scalars(select(Worker).where(Worker.id >= FIRST_ID).order_by(Worker.id)):
            print(f"  {w.id} {w.name} {w.phone} {w.skills} {'在岗' if w.on_duty else '不在岗'}")
        print("\n企业成员（编号 姓名 手机号 企业 部门 角色 是否启用）")
        for m in db.scalars(select(Member).where(Member.id >= FIRST_ID).order_by(Member.id)):
            dept = m.department.name if m.department else "-"
            role = ROLES[m.role]
            print(f"  {m.id} {m.name} {m.phone} {m.enterprise.name} {dept} {role} {'启用' if m.active else '停用'}")


if __name__ == "__main__":
    main()
