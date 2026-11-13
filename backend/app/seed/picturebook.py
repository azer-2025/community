"""绘本伴读演示数据（D-135）：成长伙伴的演示孩子「小雨」的书架上有 2 本绘本。

演示数据不调生图模型，插图记成「没画出来」，打开书能点「补画插图」真画（测试服务器有百炼密钥时）。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.picturebook import Picturebook, PicturebookPage
from ..models.study import ChildProfile

REQUIRES = ("study",)

BOOKS = [
    {
        "days": 4,
        "theme": "勇气",
        "hero": "小兔子",
        "age": 8,
        "title": "敢过小木桥的跳跳",
        "look": "一只白色的小兔子，长耳朵，系着红色围巾",
        "pages": [
            (
                "森林里住着一只小兔子，名叫跳跳。跳跳什么都好，就是有点胆小。",
                "白色小兔子站在森林小屋门口，害羞地抓着围巾",
            ),
            ("小河上有一座摇摇晃晃的小木桥，桥那边是开满野花的山坡。", "小河上一座窄窄的木桥，对岸是开满野花的山坡"),
            ("小伙伴们一个个跳过了桥，在对岸向跳跳招手：「快来呀！」", "小松鼠和小鹿在对岸挥手，小兔子站在桥头"),
            ("跳跳的腿有点发抖。它闭上眼睛，又睁开眼睛，还是不敢迈步。", "小兔子站在桥头，耳朵耷拉着，很紧张"),
            ("老乌龟慢慢爬过来说：「别看下面，看着前面，一步一步走。」", "一只慈祥的老乌龟在桥边和小兔子说话"),
            ("跳跳深吸一口气，看着前面的野花，一步、两步、三步……", "小兔子小心地走在木桥中间，眼睛看着前方"),
            ("它走过来了！小伙伴们欢呼着把跳跳围在中间。", "小兔子站在开满野花的山坡上，小伙伴们围着它欢呼"),
            ("从那天起，跳跳知道了：害怕的时候，一步一步来，就能走过去。", "夕阳下，小兔子开心地在花丛中蹦跳"),
        ],
        "questions": [
            {
                "q": "跳跳一开始为什么不敢过桥？",
                "options": ["桥太远了", "桥摇摇晃晃，它有点胆小", "它不想去山坡"],
                "answer": 1,
                "why": "故事里说跳跳有点胆小，小木桥又摇摇晃晃。",
            },
            {
                "q": "是谁教跳跳怎么过桥的？",
                "options": ["小松鼠", "老乌龟", "小鹿"],
                "answer": 1,
                "why": "老乌龟告诉它看着前面、一步一步走。",
            },
            {
                "q": "这个故事告诉我们什么？",
                "options": ["害怕时一步一步来就能做到", "不要去河边", "兔子跑得最快"],
                "answer": 0,
                "why": "跳跳一步一步走，最后走过了小木桥。",
            },
        ],
        "answers": [1, 1, 0],
    },
    {
        "days": 1,
        "theme": "太空探险",
        "hero": "小宇航员",
        "age": 8,
        "title": "月亮上的生日派对",
        "look": "一个穿白色宇航服、头盔上贴着星星贴纸的小男孩",
        "pages": [
            ("小宇航员乐乐有一个愿望：去月亮上过生日。", "小男孩穿着宇航服，趴在窗边看月亮"),
            ("火箭「呼——」地一声起飞了，地球变得像一颗蓝色的玻璃球。", "小火箭飞向太空，身后是蓝色的地球"),
            ("月亮上静悄悄的，到处是圆圆的坑，乐乐一跳就跳得好高好高。", "小宇航员在月球表面高高跳起"),
            ("可是，月亮上没有朋友，乐乐有点孤单。", "小宇航员坐在月球坑边，望着星空"),
            ("忽然，星星们一闪一闪地飞过来：「我们来陪你过生日！」", "许多会发光的小星星围着小宇航员"),
            ("彗星拖着长尾巴当彩带，地球在远处像一个蓝色的大气球。", "彗星划过，远处是蓝色地球，像派对装饰"),
            ("乐乐许了一个愿：希望每个小朋友都能看到这么美的星空。", "小宇航员闭着眼睛许愿，面前是星星做的蛋糕"),
        ],
        "questions": [
            {
                "q": "乐乐想去月亮上做什么？",
                "options": ["找宝藏", "过生日", "种花"],
                "answer": 1,
                "why": "乐乐的愿望是去月亮上过生日。",
            },
            {
                "q": "在月亮上，乐乐为什么能跳得很高？",
                "options": ["他穿了弹簧鞋", "月亮上的引力小", "他会飞"],
                "answer": 1,
                "why": "月亮的引力比地球小，所以跳得高。",
            },
            {
                "q": "谁来陪乐乐过生日？",
                "options": ["星星们", "小兔子", "外星人"],
                "answer": 0,
                "why": "星星们飞过来陪他过生日。",
            },
        ],
        "answers": [],
    },
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    child = db.scalars(select(ChildProfile).where(ChildProfile.nickname == "小雨").order_by(ChildProfile.id)).first()
    if child is None:
        return
    for b in BOOKS:
        at = now - timedelta(days=b["days"], hours=rng.randint(1, 5))
        db.add(
            Picturebook(
                child_id=child.id,
                theme=b["theme"],
                hero=b["hero"],
                age=b["age"],
                title=b["title"],
                hero_look=b["look"],
                status="done",
                questions=b["questions"],
                answers=b["answers"],
                created_at=at,
                done_at=at + timedelta(minutes=2),
                read_at=at + timedelta(minutes=10) if b["answers"] else None,
                pages=[
                    PicturebookPage(no=i, text=text, scene=scene, status="failed")
                    for i, (text, scene) in enumerate(b["pages"], 1)
                ],
            )
        )
