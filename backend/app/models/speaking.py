"""口语陪练（D-135，docs/rules/kids_learning.md「口语陪练」）：场景课、孩子的一次练习、练习里的每一句。

练习挂在儿童档案上（child_id），删档案时一起删；录音转完文字就删，不存孩子的声音。
"""

from datetime import datetime
from typing import Any

from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, backref, mapped_column, relationship

from ..db import Base
from ..timeutil import utcnow
from .study import ChildProfile


class SpeakingScene(Base):
    """一课：某个级别的一个英语情景（问路、点餐、自我介绍……），演示数据里灌。"""

    __tablename__ = "speaking_scene"
    id: Mapped[int] = mapped_column(primary_key=True)
    level: Mapped[str] = mapped_column(String(10), index=True)  # rules/kids_learning.py 的 SPEAKING_LEVELS
    title: Mapped[str] = mapped_column(String(30))  # 中文名：问路
    title_en: Mapped[str] = mapped_column(String(60))  # Asking the Way
    role: Mapped[str] = mapped_column(String(60))  # 成长伙伴扮谁：a police officer
    goal: Mapped[str] = mapped_column(String(200))  # 这一课练什么（给孩子看）
    opener: Mapped[str] = mapped_column(Text)  # 角色先说的第一句（英文）
    opener_zh: Mapped[str] = mapped_column(Text, default="")
    sample: Mapped[str] = mapped_column(Text, default="")  # 第一句孩子可以怎么回
    words: Mapped[list[Any]] = mapped_column(JSON, default=list)  # 这一课的重点词句
    order: Mapped[int] = mapped_column(Integer, default=0)


class SpeakingPractice(Base):
    __tablename__ = "speaking_practice"
    id: Mapped[int] = mapped_column(primary_key=True)
    child_id: Mapped[int] = mapped_column(ForeignKey("child_profile.id", ondelete="CASCADE"), index=True)
    scene_id: Mapped[int] = mapped_column(ForeignKey("speaking_scene.id"))
    level: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(10), default="going")  # going 练习中 / done 练完
    score: Mapped[int | None] = mapped_column(Integer)  # 练完时各句平均分
    band: Mapped[str] = mapped_column(String(10), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    scene: Mapped[SpeakingScene] = relationship()
    turns: Mapped[list["SpeakingTurn"]] = relationship(cascade="all, delete-orphan", order_by="SpeakingTurn.id")
    child: Mapped[ChildProfile] = relationship(
        backref=backref("speaking_practices", cascade="all, delete-orphan", passive_deletes=True)
    )


class SpeakingTurn(Base):
    """一句。role=ai：角色说的英文、中文意思、「你可以这样说」；role=child：转出来的文字、逐词对照、纠错和分数。"""

    __tablename__ = "speaking_turn"
    id: Mapped[int] = mapped_column(primary_key=True)
    practice_id: Mapped[int] = mapped_column(ForeignKey("speaking_practice.id", ondelete="CASCADE"), index=True)
    role: Mapped[str] = mapped_column(String(10))  # ai / child
    text: Mapped[str] = mapped_column(Text)
    text_zh: Mapped[str] = mapped_column(Text, default="")
    sample: Mapped[str] = mapped_column(Text, default="")  # ai 句：孩子下一句可以这样说
    expected: Mapped[str] = mapped_column(Text, default="")  # child 句：拿来对照的期望句
    via: Mapped[str] = mapped_column(String(10), default="voice")  # child 句：voice 说的 / text 打字
    words: Mapped[list[Any]] = mapped_column(JSON, default=list)  # child 句：期望句逐词 [{"w": "the", "ok": true}]
    errors: Mapped[list[Any]] = mapped_column(JSON, default=list)  # child 句：[{"wrong","right","why"}]
    better: Mapped[str] = mapped_column(Text, default="")  # child 句：更好的说法
    score: Mapped[int | None] = mapped_column(Integer)
    guard: Mapped[str] = mapped_column(String(10), default="")  # blocked：内容安全拦下（不存原文）
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
