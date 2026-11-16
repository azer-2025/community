"""社区招聘（A，D-136、D-148）：居民的简历和优化记录、社区发布的岗位、投递与社区跟进、求职意向登记、模拟面试。

居民端目录是 services/jobs/；后端域叫 career，因为 jobs 是定时任务框架（D-119）。规则见 docs/rules/career.md。
D-148 起岗位由社区发布并核实：来源分社区岗位、周边商户、居民家里、写字楼企业四类（publisher_kind），
写字楼企业的岗位才挂 enterprise_id。联系方式不存，一律由社区转达。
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
    """社区发布的一个岗位：谁要人（发布方）、在哪、全职还是零工、给多少钱、什么时间。"""

    __tablename__ = "career_job"
    id: Mapped[int] = mapped_column(primary_key=True)
    publisher_kind: Mapped[str] = mapped_column(String(12), default="enterprise")  # rules.PUBLISHER_KINDS
    publisher: Mapped[str] = mapped_column(String(40), default="")  # 发布方名称：居委会、某某小店、3 栋王阿姨家
    enterprise_id: Mapped[int | None] = mapped_column(ForeignKey("enterprise.id"), index=True)  # 写字楼企业才有
    title: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(10))  # rules.CATEGORIES
    work_type: Mapped[str] = mapped_column(String(10), default="full")  # rules.WORK_TYPES
    salary_min: Mapped[int | None] = mapped_column(Integer)  # 元 / salary_unit；面议是空
    salary_max: Mapped[int | None] = mapped_column(Integer)
    salary_unit: Mapped[str] = mapped_column(String(4), default="月")  # rules.SALARY_UNITS
    place: Mapped[str] = mapped_column(String(60), default="")  # 在哪：社区党群服务中心 1 楼、5 栋
    distance: Mapped[str] = mapped_column(String(20), default="")  # 离小区多远：小区里、步行 5 分钟
    schedule: Mapped[str] = mapped_column(String(60), default="")  # 时间要求：周一到周五 8:30-17:30
    headcount: Mapped[int] = mapped_column(Integer, default=1)
    education: Mapped[str] = mapped_column(String(10), default="不限")  # rules.EDUCATIONS
    experience: Mapped[str] = mapped_column(String(20), default="不限")
    tags: Mapped[list] = mapped_column(JSON, default=list)  # 双休、五险一金、可兼职……
    description: Mapped[str] = mapped_column(Text, default="")  # 做什么
    requirements: Mapped[str] = mapped_column(Text, default="")  # 要什么样的人
    verified: Mapped[bool] = mapped_column(Boolean, default=False)  # 社区核实过（上门看过、对过执照）
    verifier: Mapped[str] = mapped_column(String(40), default="")  # 谁核实的
    verified_at: Mapped[datetime | None] = mapped_column(DateTime)
    staff_id: Mapped[int | None] = mapped_column(ForeignKey("staff.id"))  # 社区里谁发布的
    open: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CareerApplication(Base):
    """一次投递：投的时候把简历原样存一份，用人方看到的就是这一版；社区招聘专员推进状态，每一步记在 steps。"""

    __tablename__ = "career_application"
    __table_args__ = (UniqueConstraint("job_id", "resident_id", name="uq_career_application"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(ForeignKey("career_job.id"))
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    resume: Mapped[str] = mapped_column(Text)
    note: Mapped[str] = mapped_column(String(200), default="")
    status: Mapped[str] = mapped_column(String(10), default="submitted")  # rules.APPLICATION_STATUS
    steps: Mapped[list] = mapped_column(JSON, default=list)  # [{"status", "at", "note"}]，社区每推进一步记一条
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)


class CareerIntent(Base):
    """居民在社区登记的求职意向：想找什么活、什么时间有空；社区有合适的岗位就推荐给他（pushed）。"""

    __tablename__ = "career_intent"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), unique=True)
    wish: Mapped[str] = mapped_column(String(60))
    work_types: Mapped[list] = mapped_column(JSON, default=list)  # rules.WORK_TYPES 的键
    times: Mapped[list] = mapped_column(JSON, default=list)  # rules.INTENT_TIMES
    reach: Mapped[str] = mapped_column(String(20), default="")  # 离家多远能接受：rules.INTENT_RANGES
    note: Mapped[str] = mapped_column(String(200), default="")
    active: Mapped[bool] = mapped_column(Boolean, default=True)  # 居民点了「不找了」就是 False
    pushed: Mapped[list] = mapped_column(JSON, default=list)  # [{"job_id", "at", "note"}] 社区推荐的岗位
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
