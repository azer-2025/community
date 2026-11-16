"""演示数据：1 栋楼 100 户、5 位师傅、10 位老人，以及近两周的工单、告警、会话和调用日志。

只在 DEV_MODE 且库为空时灌入。一个功能域一个文件（seed/<域>.py），每个文件提供：

- `REQUIRES`：依赖哪些域的演示数据（如工单依赖房屋与师傅），按它排执行顺序；
- `seed(db, rng, now)`：灌本域数据，需要别的域的数据就从库里查。

每个域用自己的固定随机种子，数据可复现，且新增一个域不会改变其他域的数据。新增域只加文件，不改这里。
"""

import random
from datetime import datetime
from types import ModuleType

import sqlalchemy as sa  # 不写 from sqlalchemy import select：子模块 seed/select.py（D-146）加载后会盖掉包里的 select
from sqlalchemy.orm import Session

from ..autoload import submodules
from ..models.staff import Staff
from ..timeutil import utcnow

SEED = 20261109


def domain(module: ModuleType) -> str:
    return module.__name__.rsplit(".", 1)[1]


def ordered(modules: list[ModuleType]) -> list[ModuleType]:
    """按 REQUIRES 排序：被依赖的域先执行；没有依赖关系的按域名排，顺序固定。"""
    by_name = {domain(m): m for m in modules}
    done: list[ModuleType] = []
    visiting: set[str] = set()

    def visit(name: str) -> None:
        if by_name[name] in done:
            return
        if name in visiting:
            raise RuntimeError(f"演示数据依赖成环：{name}")
        visiting.add(name)
        for dep in getattr(by_name[name], "REQUIRES", ()):
            if dep not in by_name:
                raise RuntimeError(f"seed/{name}.py 依赖的域不存在：{dep}")
            visit(dep)
        visiting.discard(name)
        done.append(by_name[name])

    for name in sorted(by_name):
        visit(name)
    return done


def seed_if_empty(db: Session, now: datetime | None = None) -> None:
    if db.scalar(sa.select(sa.func.count()).select_from(Staff)):
        return
    now = now or utcnow()
    for module in ordered(submodules(__name__, __path__)):
        module.seed(db, random.Random(f"{SEED}:{domain(module)}"), now)
        db.flush()
    db.commit()
