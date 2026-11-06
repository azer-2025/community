"""AI 办公助手（A，docs/services.md）：会议录音 → 转码 → 转写（A2-60、A2-61），之后接纪要（A3）。

规则见 docs/rules/office.md。录音原件是对象存储 office 桶里的一个文件（分片直传），转写用的音频
（单声道 16 kHz）由中台转码后另存在同一个桶里。
"""

from datetime import datetime

from sqlalchemy import DateTime, Float, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow

# 会议的处理状态：上传中 → 转码中 → 转写中 → 完成；任何一步出错是「失败」，可以重试
UPLOADING, TRANSCODING, TRANSCRIBING, DONE, FAILED = "uploading", "transcoding", "transcribing", "done", "failed"
STATUS_NAMES = {UPLOADING: "上传中", TRANSCODING: "转码中", TRANSCRIBING: "转写中", DONE: "已完成", FAILED: "失败"}
WORKING = (TRANSCODING, TRANSCRIBING)  # 后台在处理的状态；服务重启后从这里接着做


class Meeting(Base):
    __tablename__ = "office_meeting"
    __table_args__ = (Index("ix_office_meeting_list", "member_id", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    enterprise_id: Mapped[int] = mapped_column(ForeignKey("enterprise.id"), index=True)
    member_id: Mapped[int] = mapped_column(ForeignKey("enterprise_member.id"))  # 上传的人，只有他能看（一期）
    title: Mapped[str] = mapped_column(String(60))
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"), unique=True)  # 录音原件
    speakers: Mapped[int | None] = mapped_column(Integer)  # 上传时填的说话人数，空 = 自动判断
    status: Mapped[str] = mapped_column(String(12), default=UPLOADING)
    error: Mapped[str] = mapped_column(String(200), default="")  # 失败原因，给人看
    audio_key: Mapped[str] = mapped_column(String(200), default="")  # 转码后的音频，空 = 还没转码
    seconds: Mapped[float | None] = mapped_column(Float)  # 录音时长
    cost_yuan: Mapped[float | None] = mapped_column(Float)  # 转写估算费用
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)


class MeetingSentence(Base):
    """转写出来的一句话。speaker 从 0 起（页面显示「说话人 1」），没区分出说话人是空。"""

    __tablename__ = "office_meeting_sentence"
    __table_args__ = (Index("ix_office_meeting_sentence_order", "meeting_id", "seq"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    meeting_id: Mapped[int] = mapped_column(ForeignKey("office_meeting.id"))
    seq: Mapped[int] = mapped_column(Integer)
    begin_ms: Mapped[int] = mapped_column(Integer)
    end_ms: Mapped[int] = mapped_column(Integer)
    speaker: Mapped[int | None] = mapped_column(Integer)
    text: Mapped[str] = mapped_column(Text)
