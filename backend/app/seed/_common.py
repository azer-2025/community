"""各域演示数据共用的姓名、手机号生成。"""

import random

DEMO_PASSWORD = "Hys@2026"
SURNAMES = "王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾萧田董袁潘蒋蔡余杜叶程魏苏吕丁任沈姚卢"
GIVEN = [
    "伟",
    "芳",
    "娜",
    "敏",
    "静",
    "磊",
    "洋",
    "勇",
    "艳",
    "杰",
    "娟",
    "涛",
    "明",
    "超",
    "秀英",
    "霞",
    "平",
    "刚",
    "桂英",
    "建华",
    "志强",
    "丽",
    "红梅",
    "海燕",
    "晓东",
    "文斌",
    "雪",
    "子涵",
    "浩然",
    "欣怡",
    "宇航",
    "思远",
    "佳琪",
    "梓萱",
    "国庆",
    "玉兰",
]


def person_name(rng: random.Random) -> str:
    return rng.choice(SURNAMES) + rng.choice(GIVEN)


def phone(rng: random.Random) -> str:
    return "1" + rng.choice("35789") + "".join(rng.choice("0123456789") for _ in range(9))
