"""多模态模型调用记录（A1-47，A）：每次调用一条，记模型、用量和估算费用。"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class AiCall(Base):
    """一次多模态模型调用。费用按 app/ai/pricing.py 的单价估算，实际以百炼账单为准。"""

    __tablename__ = "ai_call"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    capability: Mapped[str] = mapped_column(String(20))  # vision / ocr / text_to_image / image_edit / ...
    model: Mapped[str] = mapped_column(String(40), index=True)
    caller: Mapped[str] = mapped_column(String(40))  # 谁调的：cli、某个服务的域名
    ok: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(String(300))
    elapsed_ms: Mapped[int] = mapped_column(Integer)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    images: Mapped[int] = mapped_column(Integer, default=0)  # 生成的图片张数
    seconds: Mapped[float] = mapped_column(Float, default=0)  # 生成的视频秒数 / 识别的语音秒数
    cost_yuan: Mapped[float] = mapped_column(Float, default=0)
