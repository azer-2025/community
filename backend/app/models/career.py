"""求职（A，D-136）：居民的简历和优化记录、写字楼企业发的岗位、投递、模拟面试。

居民端目录是 services/jobs/；后端域叫 career，因为 jobs 是定时任务框架（D-119）。规则见 docs/rules/career.md。
岗位挂在企业（enterprise）上；企业端发布、处理投递以后做，一期岗位由演示数据和后台灌入。
"""

from datetime import datetime

from sqlalchemy import JSON, Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class CareerResume(Base):
    """居民的简历：一人一份，文字（拍照的识别成文字后由居民改好再存）。"""

    __tablename__ = "career_resume"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    content: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CareerReview(Base):
    """一次简历优化：按哪个方向看、大模型给的建议和改写版本。"""

    __tablename__ = "career_review"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    target: Mapped[str] = mapped_column(String(40), default="")
    original: Mapped[str] = mapped_column(Text)
    score: Mapped[int] = mapped_column(Integer, default=0)  # 0～10
    summary: Mapped[str] = mapped_column(String(300), default="")
    suggestions: Mapped[list] = mapped_column(JSON, default=list)  # [{"title", "detail"}]
    rewritten: Mapped[str] = mapped_column(Text, default="")
    adopted: Mapped[bool] = mapped_column(Boolean, default=False)  # 居民点了「用这一版」
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CareerJob(Base):
    """写字楼企业发的一个岗位。"""

    __tablename__ = "career_job"
    id: Mapped[int] = mapped_column(primary_key=True)
    enterprise_id: Mapped[int] = mapped_column(ForeignKey("enterprise.id"), index=True)
    title: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(10))  # rules.CATEGORIES
    salary_min: Mapped[int | None] = mapped_column(Integer)  # 元 / 月；面议是空
    salary_max: Mapped[int | None] = mapped_column(Integer)
    headcount: Mapped[int] = mapped_column(Integer, default=1)
    education: Mapped[str] = mapped_column(String(10), default="不限")  # rules.EDUCATIONS
    experience: Mapped[str] = mapped_column(String(20), default="不限")
    tags: Mapped[list] = mapped_column(JSON, default=list)  # 双休、五险一金、可兼职……
    description: Mapped[str] = mapped_column(Text, default="")  # 做什么
    requirements: Mapped[str] = mapped_column(Text, default="")  # 要什么样的人
    open: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CareerApplication(Base):
    """一次投递：投的时候把简历原样存一份，企业看到的就是这一版。"""

    __tablename__ = "career_application"
    __table_args__ = (UniqueConstraint("job_id", "resident_id", name="uq_career_application"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("career_job.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    resume: Mapped[str] = mapped_column(Text)
    note: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(10), default="submitted")  # rules.APPLICATION_STATUS
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CareerInterview(Base):
    """一场模拟面试：开场时出好题，居民逐题回答、AI 逐题点评，答完给总评。"""

    __tablename__ = "career_interview"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    job_id: Mapped[int | None] = mapped_column(ForeignKey("career_job.id"))
    title: Mapped[str] = mapped_column(String(40))  # 面的什么岗位
    turns: Mapped[list] = mapped_column(
        JSON, default=list
    )  # [{"question", "answer", "voice", "score", "comment", "better"}]
    score: Mapped[int | None] = mapped_column(Integer)  # 总评分，答完才有
    summary: Mapped[dict] = mapped_column(JSON, default=dict)  # {"comment", "strengths": [], "improve": []}
    finished_at: Mapped[datetime | None] = mapped_column(DateTime)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
