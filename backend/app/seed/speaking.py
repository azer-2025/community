"""口语陪练演示数据（D-135）：一年级到初中每个级别 3 课场景课；成长伙伴的演示孩子「小雨」（三年级）练过 3 次。"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.speaking import SpeakingPractice, SpeakingScene, SpeakingTurn
from ..models.study import ChildProfile
from ..rules.kids_learning import SPEAKING_BANDS, band_of
from ..services.speaking import compare, turn_score

REQUIRES = ("study",)

# 级别 → [(中文名, 英文名, 角色, 目标, 开场白, 开场白中文, 孩子可以这样回, 重点词句)]
SCENES: dict[str, list[tuple]] = {
    "一年级": [
        (
            "打招呼",
            "Say Hello",
            "a friendly classmate",
            "学会用 Hello、Hi、Goodbye 打招呼",
            "Hello! I'm Lily. What's your name?",
            "你好！我是莉莉。你叫什么名字？",
            "Hello! My name is Tom.",
            ["Hello", "My name is…", "Goodbye"],
        ),
        (
            "认颜色",
            "Colors",
            "an art teacher",
            "说出常见颜色：red、blue、yellow",
            "Look at my crayons! What color do you like?",
            "看我的蜡笔！你喜欢什么颜色？",
            "I like red.",
            ["red", "blue", "I like…"],
        ),
        (
            "数数",
            "Numbers",
            "a toy shop owner",
            "用英文数 1 到 10",
            "Hi! How many balls can you see?",
            "嗨！你能看到几个球？",
            "I can see three balls.",
            ["one to ten", "How many…?", "I can see…"],
        ),
    ],
    "二年级": [
        (
            "我的家人",
            "My Family",
            "a new friend",
            "介绍爸爸妈妈和兄弟姐妹",
            "Hi! Who is in your family?",
            "嗨！你家里有谁呀？",
            "My father, my mother and me.",
            ["father", "mother", "This is my…"],
        ),
        (
            "动物园",
            "At the Zoo",
            "a zookeeper",
            "说出动物名字和它们的样子",
            "Welcome to the zoo! Which animal do you want to see?",
            "欢迎来动物园！你想看什么动物？",
            "I want to see the panda.",
            ["panda", "monkey", "I want to see…"],
        ),
        (
            "水果店",
            "Fruit Shop",
            "a fruit seller",
            "说想要什么水果、要几个",
            "Good morning! What fruit would you like?",
            "早上好！你想要什么水果？",
            "I'd like some apples, please.",
            ["apple", "banana", "I'd like…"],
        ),
    ],
    "三年级": [
        (
            "自我介绍",
            "About Me",
            "a new classmate",
            "介绍名字、年龄、爱好",
            "Hi! I'm new here. Can you tell me about yourself?",
            "嗨！我是新来的，能介绍一下你自己吗？",
            "My name is Xiaoyu. I'm nine years old.",
            ["I'm … years old", "I like…", "My hobby is…"],
        ),
        (
            "点餐",
            "Ordering Food",
            "a waiter at a restaurant",
            "在餐厅点餐、说想吃什么",
            "Hello! Welcome to Happy Restaurant. What would you like?",
            "你好！欢迎来快乐餐厅。你想吃点什么？",
            "I'd like a hamburger, please.",
            ["I'd like…", "please", "Thank you"],
        ),
        (
            "问路",
            "Asking the Way",
            "a police officer",
            "问去某个地方怎么走，听懂左转右转",
            "Hi there! Do you need some help?",
            "你好！需要帮忙吗？",
            "Yes. Where is the library, please?",
            ["Where is…?", "turn left", "go straight"],
        ),
    ],
    "四年级": [
        (
            "看病",
            "At the Doctor's",
            "a doctor",
            "说出哪里不舒服",
            "Hello. What's wrong with you today?",
            "你好，今天哪里不舒服？",
            "I have a headache.",
            ["I have a…", "headache", "fever"],
        ),
        (
            "买衣服",
            "Shopping for Clothes",
            "a shop assistant",
            "问价格、说尺码颜色",
            "Hi! Can I help you?",
            "你好！需要帮忙吗？",
            "Yes. I want a blue T-shirt.",
            ["How much is it?", "size", "Can I try it on?"],
        ),
        (
            "周末计划",
            "Weekend Plans",
            "your English teacher",
            "用 be going to 说周末打算",
            "What are you going to do this weekend?",
            "这个周末你打算做什么？",
            "I'm going to visit my grandma.",
            ["be going to", "this weekend", "with my family"],
        ),
    ],
    "五年级": [
        (
            "问路",
            "Asking the Way",
            "a local resident",
            "听懂并复述路线",
            "Excuse me, you look lost. Where do you want to go?",
            "打扰一下，你好像迷路了。你要去哪？",
            "I want to go to the museum. How can I get there?",
            ["How can I get to…?", "next to", "across from"],
        ),
        (
            "天气",
            "Talking about Weather",
            "a weather reporter",
            "描述天气、根据天气安排活动",
            "Good morning! What's the weather like in your city today?",
            "早上好！你那里今天天气怎么样？",
            "It's sunny and warm.",
            ["sunny", "rainy", "What's the weather like?"],
        ),
        (
            "图书馆",
            "In the Library",
            "a librarian",
            "借书还书、问规定",
            "Hello! Are you looking for a book?",
            "你好！在找书吗？",
            "Yes. I'm looking for a storybook.",
            ["borrow", "return", "How long can I keep it?"],
        ),
    ],
    "六年级": [
        (
            "自我介绍",
            "Introducing Myself",
            "an exchange student",
            "完整介绍自己和学校生活",
            "Hi! I'm Emma from London. Tell me about your school life!",
            "嗨！我是来自伦敦的艾玛。说说你的学校生活吧！",
            "Hi Emma! I'm in Grade Six. I like English and PE.",
            ["subject", "favourite", "after school"],
        ),
        (
            "点餐",
            "Ordering at a Café",
            "a café waiter",
            "点餐、问价、礼貌结账",
            "Good afternoon! Are you ready to order?",
            "下午好！可以点餐了吗？",
            "Yes. Can I have a sandwich and some orange juice?",
            ["Can I have…?", "How much…?", "the bill"],
        ),
        (
            "旅行",
            "Travel Plans",
            "a travel agent",
            "说旅行目的地、交通方式和时间",
            "Hello! Where would you like to travel this summer?",
            "你好！今年暑假想去哪里旅行？",
            "I'd like to go to Beijing by train.",
            ["by train", "for a week", "I'd like to…"],
        ),
    ],
    "初中": [
        (
            "问路",
            "Asking for Directions",
            "a stranger on the street",
            "礼貌问路、确认路线",
            "Excuse me, can I help you find something?",
            "打扰了，需要帮你找什么地方吗？",
            "Yes, please. Could you tell me how to get to the nearest subway station?",
            ["Could you tell me…?", "the nearest", "on your right"],
        ),
        (
            "面试社团",
            "Joining a Club",
            "the head of the English club",
            "说清楚为什么想加入、自己的特长",
            "Welcome! Why do you want to join our English club?",
            "欢迎！你为什么想加入英语社？",
            "Because I want to improve my spoken English.",
            ["improve", "be good at", "I'm interested in…"],
        ),
        (
            "环保话题",
            "Protecting the Environment",
            "a classmate",
            "说说能为环保做的事",
            "What can we do to protect the environment?",
            "我们能为保护环境做些什么？",
            "We can save water and recycle paper.",
            ["recycle", "save energy", "reduce plastic"],
        ),
    ],
}

# 小雨练过的：几天前、哪一课（三年级第几课）、孩子说的话
PRACTICES = [
    (
        5,
        0,
        [
            "My name is Xiaoyu. I'm nine years old.",
            "I like drawing and play football.",
            "My favourite food is dumplings.",
        ],
    ),
    (3, 1, ["I'd like a hamburger, please.", "And a orange juice.", "No, thank you. How much is it?"]),
    (1, 2, ["Yes. Where is the library, please?", "Turn left and go straight?", "Thank you very much!"]),
]
REPLIES = {
    0: [
        (
            "Nice to meet you, Xiaoyu! What do you like to do?",
            "很高兴认识你，小雨！你喜欢做什么？",
            "I like drawing.",
            [],
            90,
        ),
        (
            "Cool! What's your favourite food?",
            "真酷！你最喜欢什么食物？",
            "My favourite food is noodles.",
            [{"wrong": "play football", "right": "playing football", "why": "like 后面接动词要用 -ing 形式"}],
            78,
        ),
        ("Yummy! I love dumplings too. See you in class!", "好吃！我也爱饺子。课上见！", "See you!", [], 92),
    ],
    1: [
        ("Sure! Anything to drink?", "好的！要喝点什么吗？", "An orange juice, please.", [], 88),
        (
            "OK. Anything else?",
            "好的。还要别的吗？",
            "No, thank you.",
            [{"wrong": "a orange juice", "right": "an orange juice", "why": "orange 以元音开头，前面用 an"}],
            72,
        ),
        ("It's twenty-five yuan. Thank you!", "一共二十五元。谢谢！", "Here you are.", [], 86),
    ],
    2: [
        (
            "Go straight and turn left at the second crossing.",
            "直走，在第二个路口左转。",
            "Turn left at the second crossing?",
            [],
            85,
        ),
        (
            "Yes, that's right. It's next to the park.",
            "对，没错。就在公园旁边。",
            "Thank you very much!",
            [
                {
                    "wrong": "Turn left and go straight?",
                    "right": "Go straight and turn left?",
                    "why": "顺序说反了：先直走再左转",
                }
            ],
            70,
        ),
        ("You're welcome. Have a nice day!", "不客气，祝你今天愉快！", "You too!", [], 95),
    ],
}


def seed_scenes(db: Session) -> list[SpeakingScene]:
    rows = []
    for level, items in SCENES.items():
        for n, (title, title_en, role, goal, opener, opener_zh, sample, words) in enumerate(items):
            rows.append(
                SpeakingScene(
                    level=level,
                    title=title,
                    title_en=title_en,
                    role=role,
                    goal=goal,
                    opener=opener,
                    opener_zh=opener_zh,
                    sample=sample,
                    words=words,
                    order=(n + 1) * 10,
                )
            )
    db.add_all(rows)
    db.flush()
    return rows


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    scenes = seed_scenes(db)
    child = db.scalars(select(ChildProfile).where(ChildProfile.nickname == "小雨").order_by(ChildProfile.id)).first()
    if child is None:
        return
    level_scenes = [s for s in scenes if s.level == "三年级"]
    for days_ago, idx, said in PRACTICES:
        scene = level_scenes[idx]
        at = now - timedelta(days=days_ago, hours=rng.randint(1, 4))
        p = SpeakingPractice(child_id=child.id, scene_id=scene.id, level=scene.level, created_at=at, status="done")
        p.turns.append(
            SpeakingTurn(role="ai", text=scene.opener, text_zh=scene.opener_zh, sample=scene.sample, created_at=at)
        )
        expected = scene.sample
        for n, text in enumerate(said):
            reply, reply_zh, sample, errors, model_score = REPLIES[idx][n]
            words, match = compare(expected, text)
            p.turns.append(
                SpeakingTurn(
                    role="child",
                    text=text,
                    expected=expected,
                    words=words,
                    errors=errors,
                    better=errors[0]["right"] if errors else text,
                    score=turn_score(match, bool(expected), model_score),
                    created_at=at + timedelta(minutes=n * 2 + 1),
                )
            )
            p.turns.append(
                SpeakingTurn(
                    role="ai", text=reply, text_zh=reply_zh, sample=sample, created_at=at + timedelta(minutes=n * 2 + 2)
                )
            )
            expected = sample
        scores = [t.score for t in p.turns if t.role == "child"]
        p.score = round(sum(scores) / len(scores))
        p.band = band_of(p.score, SPEAKING_BANDS)
        p.finished_at = at + timedelta(minutes=8)
        db.add(p)
