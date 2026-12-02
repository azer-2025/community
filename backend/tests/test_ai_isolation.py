"""AI 功能的越权隔离（D-245）：别人的会话、别人的商户数据，一律当没有。

商户隔离本身在 `test_merchant_isolation.py` 里已覆盖（令牌类型、别家内容 404、别家门店商品 404）。
这里补 **AI 相关的两条**：AI 店长的多轮会话只在本人手里，跨商户的 AI 成本/用量查不到对方的数据。
"""

import pytest
from fastapi import HTTPException
from sqlalchemy import select

from app.db import SessionLocal
from app.models.merchant import MerchantUser
from app.models.shop import ShopChat
from app.services import shop_agent


def user_by_phone(phone: str) -> MerchantUser:
    with SessionLocal() as db:
        return db.scalar(select(MerchantUser).where(MerchantUser.phone == phone))


def test_other_users_shop_chat_is_404():
    """A 的对话，B 拿 chat_id 接着说是 404（不是「看不见但存在」）。"""
    a, b = user_by_phone("13900000101"), user_by_phone("13900000201")
    with SessionLocal() as db:
        chat = ShopChat(merchant_user_id=a.id, messages=[{"role": "user", "content": "今天卖了多少"}])
        db.add(chat)
        db.commit()
        chat_id = chat.id
    with SessionLocal() as db:
        mine = shop_agent.chat_of(db, a, chat_id)
        assert mine.id == chat_id  # 本人的能接着用
        with pytest.raises(HTTPException) as exc:
            shop_agent.chat_of(db, b, chat_id)
        assert exc.value.status_code == 404
