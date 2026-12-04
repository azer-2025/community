"""营养菜谱（D-131，docs/rules/recipes.md）：按户共享的家人饮食情况、冰箱食材、一周菜谱。

- 户 = 同一套房 + 同一住户组（D-109），house_id + house_group 两列定一户。
- 家人（recipe_member）：称呼、饮食情况（rules.CONDITIONS 的键）、过敏忌口。不一定是居民端账号，小孩也能登记。
- 冰箱（recipe_fridge）：一样食材一行，手动加或拍冰箱照片认出来再勾选加。
- 菜谱（recipe_plan）：大模型排的 7 天早中晚、采购清单；单道菜的做法第一次看时生成，存在 dishes 里。
"""

from datetime import date, datetime

from sqlalchemy import JSON, Date, DateTime, ForeignKey, Index, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class RecipeMember(Base):
    __tablename__ = "recipe_member"
    __table_args__ = (Index("ix_recipe_member_home", "house_id", "house_group"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    name: Mapped[str] = mapped_column(String(10))
    conditions: Mapped[list[str]] = mapped_column(JSON, default=list)
    allergies: Mapped[str] = mapped_column(String(40), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RecipeFridge(Base):
    __tablename__ = "recipe_fridge"
    __table_args__ = (Index("ix_recipe_fridge_home", "house_id", "house_group"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    name: Mapped[str] = mapped_column(String(20))
    amount: Mapped[str] = mapped_column(String(20), default="")  # 「半颗」「3 个」，可不填
    source: Mapped[str] = mapped_column(String(10), default="manual")  # manual 手动 / photo 拍冰箱
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class RecipePlan(Base):
    __tablename__ = "recipe_plan"
    __table_args__ = (Index("ix_recipe_plan_home", "house_id", "house_group"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    start_on: Mapped[date] = mapped_column(Date)  # 第一天（北京日期）
    days: Mapped[list[dict]] = mapped_column(JSON)  # [{breakfast: [菜名], lunch: [...], dinner: [...]}] × 7
    shopping: Mapped[list[dict]] = mapped_column(JSON, default=list)  # [{name, amount, bought}]
    note: Mapped[str] = mapped_column(String(300), default="")  # 这一周怎么照顾家人的一句话
    dishes: Mapped[dict] = mapped_column(JSON, default=dict)  # 菜名 → {ingredients, steps, tips}
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CustomRecipe(Base):
    __tablename__ = "recipe_custom"
    __table_args__ = (
        Index("ix_recipe_custom_owner_updated", "created_by", "house_id", "house_group", "updated_at", "id"),
    )
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    name: Mapped[str] = mapped_column(String(60))
    servings: Mapped[int] = mapped_column(Integer)
    ingredients: Mapped[list[dict]] = mapped_column(JSON)
    steps: Mapped[list[str]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
