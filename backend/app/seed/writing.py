"""写作翻译演示数据（A，D-136）：演示登录的居民写过一张请假条、翻译过一段药品说明、润色过一段业主群通知。
已有库补灌：`python -m app.seed.writing`，这位居民还没有记录时才灌。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.writing import WritingRecord
from ..services.writing import tokens_of
from .assistant import demo_resident

REQUIRES = ("houses",)

RECORDS = [
    {
        "mode": "write",
        "scene": "leave",
        "tone": "formal",
        "source": "写给：李老师\n孩子发烧 38.5 度，明天请一天假，作业让同学带回来",
        "result": "李老师您好：\n\n我是三年级二班【学生姓名】的家长。孩子今天晚上发烧到 38.5 度，"
        "需要在家休息观察，想给孩子请明天（【日期】）一天的假。\n\n当天的作业麻烦您让同学帮忙带回来，孩子退烧后会及时补上。"
        "给您添麻烦了，谢谢您！\n\n家长：【姓名】\n【日期】",
    },
    {
        "mode": "translate",
        "source_lang": "en",
        "target_lang": "zh",
        "source": "Take one tablet twice daily after meals. Do not exceed the recommended dose. "
        "Keep out of reach of children.",
        "result": "每日两次，每次一片，饭后服用。请勿超过推荐剂量。请放在儿童接触不到的地方。",
        "from_photo": True,
    },
    {
        "mode": "polish",
        "source": "各位业主大家好，本周六上午九点在小区广场举行跳蚤市场，欢迎大家踊跃参加，"
        "有闲置物品的可以带过来交换，请大家互相转告，到时侯不见不散。",
        "result": "各位业主大家好：本周六上午九点在小区广场举办跳蚤市场，欢迎大家踊跃参加。"
        "有闲置物品的可以带来交换，请大家互相转告，到时候不见不散！",
        "changes": [
            {"from": "举行", "to": "举办", "why": "活动用「举办」更顺"},
            {"from": "到时侯", "to": "到时候", "why": "错别字"},
            {"from": "带过来", "to": "带来", "why": "更简洁"},
        ],
    },
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    me = demo_resident(db)
    if me is None:
        return
    for i, r in enumerate(RECORDS):
        tokens = tokens_of(r["source"]) * 2 + tokens_of(r["result"]) + rng.randint(80, 160)  # 含提示词
        db.add(WritingRecord(resident_id=me.id, tokens=tokens, created_at=now - timedelta(days=3 - i, hours=2), **r))


def main() -> None:
    from ..db import SessionLocal
    from ..schema import ensure_up_to_date
    from ..timeutil import utcnow
    from . import SEED

    ensure_up_to_date()
    with SessionLocal() as db:
        me = demo_resident(db)
        if me is None:
            print("没有演示居民（1栋），先灌演示数据")
            return
        if db.scalar(select(WritingRecord.id).where(WritingRecord.resident_id == me.id).limit(1)):
            print("演示居民已有写作翻译记录，不重复灌")
            return
        seed(db, random.Random(f"{SEED}:writing"), utcnow())
        db.commit()
        print(f"灌好了：{me.name} 的 {len(RECORDS)} 条写作翻译记录")


if __name__ == "__main__":
    main()
