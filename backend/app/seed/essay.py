"""作文批改演示数据（D-135）：成长伙伴的演示孩子「小雨」（三年级）批改过 2 篇作文。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.essay import EssayReview
from ..models.study import ChildProfile
from ..rules.kids_learning import ESSAY_BANDS, band_of

REQUIRES = ("study",)

ESSAYS = [
    {
        "days": 6,
        "title": "我的好朋友",
        "source": "photo",
        "text": (
            "我有一个好朋友，她叫小美。她有一双大大的眼睛，笑起来很好看。\n"
            "有一次我的铅笔断了，小美马上把她的铅笔借给我。我心里很感动。\n"
            "我们经常一起跳绳、一起看书。我和小美是最好的朋友，我希望我们永远是好明友。"
        ),
        "score": 78,
        "overall": "小雨写出了好朋友的样子，还用借铅笔这件小事表现了小美乐于助人，选材很好。"
        "如果把借铅笔时小美说了什么、你当时怎么想写得更细一点，文章会更打动人。注意结尾的错别字。",
        "paragraphs": [
            (
                "开头直接介绍好朋友，抓住了「大眼睛」这个特点。",
                "外貌只写了眼睛，有点单薄。",
                "可以再加一个特点，比如「她扎着两个小辫子，一跑起来就一甩一甩的」。",
            ),
            (
                "用借铅笔的事表现小美热心，选的事例很真实。",
                "事情写得太快，一句话就过去了。",
                "加上小美的动作和语言：「她从文具盒里拿出一支新铅笔，笑着说：『先用我的吧！』」",
            ),
            (
                "结尾表达了对友谊的珍惜，首尾呼应。",
                "「一起跳绳、一起看书」可以挑一件写具体。",
                "试着写一写你们跳绳时谁赢了、怎么比的。",
            ),
        ],
        "typos": [{"kind": "错别字", "wrong": "好明友", "right": "好朋友", "why": "「朋」是朋友的朋，不是明天的明"}],
        "model": "我的好朋友叫小美。她扎着两个羊角辫，一双大眼睛像两颗黑葡萄，一笑就弯成了月牙。\n\n"
        "那天上数学课，我的铅笔「啪」地断了，卷笔刀又忘在家里，我急得直冒汗。小美看见了，从文具盒里拿出一支新铅笔递给我，"
        "小声说：「先用我的吧，别着急。」那一刻，我心里暖暖的。\n\n"
        "下课后，我们常常一起跳绳。小美跳得又快又稳，她还耐心地教我怎么甩绳子。在她的帮助下，我也能一口气跳一百下了。\n\n"
        "这就是我的好朋友小美，一个热心又善良的女孩。我希望我们的友谊像小树一样，越长越高。",
    },
    {
        "days": 2,
        "title": "秋天的公园",
        "source": "text",
        "text": (
            "秋天到了，公园里的景色真美呀！\n"
            "走进公园，一排排银杏树穿上了金黄色的衣裳，风一吹，叶子像一只只蝴蝶飞下来。湖边的菊花开了，有红的、黄的、白的，五颜六色。\n"
            "小朋友们在草地上放风筝，老爷爷在亭子里下棋，大家都很开心。\n"
            "我爱秋天的公园，因为秋天的公园是一个快乐的地方。"
        ),
        "score": 88,
        "overall": "这篇作文按「走进公园—看到的景色—公园里的人」的顺序写，条理清楚；把银杏叶比作蝴蝶，比喻生动。"
        "再加一点声音、气味（比如桂花香），秋天的感觉会更足。",
        "paragraphs": [
            ("开头点题，用感叹句表达喜爱。", "", "可以加一句写天气：「天高高的，蓝得像洗过一样。」"),
            (
                "银杏叶像蝴蝶的比喻很生动，菊花写出了颜色多。",
                "只写了看到的。",
                "加上闻到的：「一阵风吹来，飘来桂花的香味。」",
            ),
            (
                "写了公园里的人，让景色有了生气。",
                "人物写得比较简单。",
                "挑放风筝的小朋友，写写风筝的样子和他们的笑声。",
            ),
            (
                "结尾总结全文，表达了喜爱之情。",
                "「秋天的公园」重复了两次。",
                "改成「我爱秋天的公园，它让我感到快乐。」",
            ),
        ],
        "typos": [],
        "model": "秋天悄悄地来了，天高高的，蓝得像刚洗过一样。周末，我和妈妈去公园散步。\n\n"
        "一进大门，就看见两排高大的银杏树。它们换上了金黄的新衣裳，风轻轻一吹，扇子似的叶子打着旋儿落下来，像一群金色的蝴蝶在跳舞。"
        "我捡起一片，夹进了书里。\n\n"
        "湖边的菊花开得正热闹，红的像火，黄的像金，白的像雪。一阵风吹来，还飘来淡淡的桂花香，我忍不住深深地吸了一口气。\n\n"
        "草地上，小朋友们拉着线奔跑，一只老鹰风筝越飞越高；亭子里，几位老爷爷围着棋盘，时而皱眉，时而哈哈大笑。\n\n"
        "秋天的公园，有美丽的颜色，有好闻的香味，还有大家的笑声。我爱这个快乐的秋天。",
    },
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    child = db.scalars(select(ChildProfile).where(ChildProfile.nickname == "小雨").order_by(ChildProfile.id)).first()
    if child is None:
        return
    for e in ESSAYS:
        at = now - timedelta(days=e["days"], hours=rng.randint(1, 5))
        parts = [p for p in e["text"].split("\n") if p.strip()]
        db.add(
            EssayReview(
                child_id=child.id,
                grade=child.grade,
                title=e["title"],
                text=e["text"],
                source=e["source"],
                status="done",
                score=e["score"],
                band=band_of(e["score"], ESSAY_BANDS),
                overall=e["overall"],
                paragraphs=[
                    {"text": text, "good": good, "problem": problem, "suggest": suggest}
                    for text, (good, problem, suggest) in zip(parts, e["paragraphs"], strict=True)
                ],
                typos=e["typos"],
                model_essay=e["model"],
                created_at=at,
                done_at=at + timedelta(seconds=40),
            )
        )
