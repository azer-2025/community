"""家族回忆录演示数据（A，D-132）：演示居民家里一本《我这一辈子》，讲述人是家里的爷爷，童年、求学、工作三章已经录了口述、
AI 整理过正文，其余章节还空着；提交过一次印制申请（已提交，等社区联系）。照片要写对象存储，演示数据不带照片。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.houses import Building, House, Resident
from ..models.memoir import MemoirBook, MemoirChapter, MemoirPrint
from ..rules import memoir as rules
from ..services import household

REQUIRES = ("houses",)
DEMO_BUILDING = "1栋"  # 和 routers/dev_demo.py 的演示楼一致

CHAPTERS = {
    "童年": (
        "（录音 11-05）我是五三年生的，生在汉阳乡下，那个时候屋里穷，兄弟姊妹五个，我是老三。"
        "小时候最喜欢的就是夏天到塘里摸鱼，摸到了就拿回去给我妈，我妈用辣椒一炒，一家人吃得蛮香。\n\n"
        "（打字 11-05）爷爷说小时候冬天没有棉鞋，穿的是奶奶纳的布鞋，脚上长冻疮。",
        "我是一九五三年生的，生在汉阳乡下。那时候屋里穷，兄弟姊妹五个，我排老三。\n\n"
        "小时候我最喜欢的，就是夏天跑到塘里摸鱼。摸到了就拿回去给我妈，她用辣椒一炒，一家人吃得蛮香。"
        "冬天就难熬了，没有棉鞋，穿的是我妈一针一线纳的布鞋，脚上年年长冻疮。",
    ),
    "求学": (
        "（录音 11-06）我读书读到初中，每天走十几里路去学堂，天不亮就出门，书包是我姐用旧衣服改的。"
        "后来家里供不起了，我就回来帮屋里种田，心里一直蛮遗憾。",
        "我读书读到初中。那时候每天要走十几里路去学堂，天不亮就出门，书包是我姐用旧衣服给我改的。\n\n"
        "后来家里实在供不起了，我就回到屋里帮着种田。这件事我心里一直蛮遗憾的。",
    ),
    "工作": (
        "（录音 11-08）七二年招工，我进了汉阳的钢厂，当学徒，师傅姓刘，对我蛮好。"
        "在厂里一干就是三十多年，从学徒干到班长，九八年厂里改制，我就退下来了。",
        "一九七二年招工，我进了汉阳的钢厂当学徒。带我的师傅姓刘，对我蛮好，手把手地教。\n\n"
        "在厂里我一干就是三十多年，从学徒干到班长。一九九八年厂里改制，我就退了下来。",
    ),
}


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    demo = db.scalars(
        select(Resident)
        .join(House, Resident.house_id == House.id)
        .join(Building, House.building_id == Building.id)
        .where(Building.name == DEMO_BUILDING, Resident.activated)
        .order_by(Resident.id)
    ).first()
    if demo is None:
        return
    when = now - timedelta(days=7)
    book = MemoirBook(
        house_id=demo.house_id,
        household_group=household.group_of(demo),
        created_by=demo.id,
        title="我这一辈子",
        narrator=f"爷爷 {demo.name[:1]}建国",
        created_at=when,
        updated_at=now - timedelta(days=4),
    )
    db.add(book)
    db.flush()
    for sort, title in enumerate(rules.DEFAULT_CHAPTERS):
        raw, text = CHAPTERS.get(title, ("", ""))
        db.add(
            MemoirChapter(
                book_id=book.id,
                sort=sort,
                title=title,
                raw=raw,
                text=text,
                ai_written=bool(text),
                updated_at=when + timedelta(days=sort),
            )
        )
    db.add(
        MemoirPrint(
            book_id=book.id,
            resident_id=demo.id,
            size="a5",
            copies=rng.choice((3, 5)),
            contact=demo.name,
            phone=demo.phone,
            note="想在爷爷八十岁生日前印好",
            created_at=now - timedelta(days=2),
        )
    )
