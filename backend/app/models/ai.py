"""多模态与文本模型调用记录（A1-47、D-243）：每次调用一条，记模型、用量、估算费用和谁花的。"""

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class AiCall(Base):
    """一次模型调用。费用按 app/ai/pricing.py 的单价估算，实际以账单为准。

    商户端（AI 店长、营销文案）会产生费用，所以记下商户和操作者；一次业务动作可能调多次模型，
    `request_id` 把它们串起来，按动作结算时看这一组（D-243）。
    """

    __tablename__ = "ai_call"
    id: Mapped[int] = mapped_column(primary_key=True)
    at: Mapped[datetime] = mapped_column(DateTime, default=utcnow, index=True)
    capability: Mapped[str] = mapped_column(String(20))  # vision / ocr / text_to_image / image_edit / text / ...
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
    # 商户归属（D-243）：谁花的钱。居民、物业、开发者的调用为空
    merchant_id: Mapped[int | None] = mapped_column(
        Integer, index=True
    )  # 不加外键：计量表不参与业务事务，也不让迁移在 PG 上挑类型
    staff_id: Mapped[int | None] = mapped_column(Integer)  # 操作的店员，商户老板本人为空
    action: Mapped[str | None] = mapped_column(String(40))  # 业务动作编码：marketing.generate / shop.ask / …
    request_id: Mapped[str | None] = mapped_column(String(40), index=True)  # 一次业务动作的关联号
