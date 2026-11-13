"""宠物管家（D-131，docs/rules/pets.md）：按户共享的宠物档案、疫苗驱虫记录、健康问答。

- 户 = 同一套房 + 同一住户组（D-109），house_id + house_group 两列定一户。
- 宠物（pet）：照片压成大图、缩略图存在 pets 桶（photo_id、thumb_id 是 stored_file）；删掉是记 removed_at，记录留着。
- 疫苗驱虫（pet_care）：做了一次记一行，next_on 是下次时间（按 rules 的间隔先排，居民可改）；首页提醒看每项最近一次。
- 问答（pet_question）：问了什么、大模型怎么答、是不是紧急（rules.URGENT_SIGNS 或模型判断）。
"""

from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class Pet(Base):
    __tablename__ = "pet"
    __table_args__ = (Index("ix_pet_home", "house_id", "house_group"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    name: Mapped[str] = mapped_column(String(10))
    species: Mapped[str] = mapped_column(String(10))  # rules.SPECIES
    breed: Mapped[str] = mapped_column(String(20), default="")
    gender: Mapped[str] = mapped_column(String(10), default="")  # rules.GENDERS
    birthday: Mapped[date | None] = mapped_column(Date)
    weight_kg: Mapped[float | None] = mapped_column(Float)
    photo_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    thumb_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))
    note: Mapped[str] = mapped_column(String(100), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    removed_at: Mapped[datetime | None] = mapped_column(DateTime)


class PetCare(Base):
    __tablename__ = "pet_care"
    id: Mapped[int] = mapped_column(primary_key=True)
    pet_id: Mapped[int] = mapped_column(ForeignKey("pet.id"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # rules.CARE_KINDS
    name: Mapped[str] = mapped_column(String(20), default="")  # 「猫三联」「狂犬疫苗」「大宠爱」
    done_on: Mapped[date] = mapped_column(Date)
    next_on: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(60), default="")
    created_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class PetQuestion(Base):
    __tablename__ = "pet_question"
    __table_args__ = (Index("ix_pet_question_home", "house_id", "house_group"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    house_id: Mapped[int] = mapped_column(ForeignKey("house.id"))
    house_group: Mapped[str] = mapped_column(String(10))
    pet_id: Mapped[int | None] = mapped_column(ForeignKey("pet.id"))
    asked_by: Mapped[int] = mapped_column(ForeignKey("resident.id"))
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[str] = mapped_column(Text)
    urgent: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
