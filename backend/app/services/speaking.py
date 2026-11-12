"""口语陪练（D-135，docs/rules/kids_learning.md「口语陪练」）：按级别和场景选课，成长伙伴扮角色用英文对话，
孩子按住说话 → 录音转文字（ai.asr）→ 和「你可以这样说」逐词对（发音）+ 模型纠语法 → 回下一句、打分。

儿童模式、时长、内容安全都用成长伙伴那一套（services/study.py）。模型调用由接口传进来（测试里换成假的）。
"""

import difflib
import json
import re
from dataclasses import dataclass
from pathlib import Path

import httpx
from sqlalchemy.orm import Session

from ..ai import asr
from ..models.speaking import SpeakingPractice, SpeakingScene
from ..rules import children as child_rules
from ..rules import kids_learning as rules
from .study import Complete, blocked_category


class ModelError(RuntimeError):
    """模型没按格式回。"""


def parse_json(text: str) -> dict:
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict):
        raise ModelError(f"模型没有按 JSON 回：{(text or '')[:200]}")
    return data


def level_of(grade: str) -> str:
    """儿童档案的年级 → 口语级别：初一到初三都是「初中」。"""
    return grade if grade in rules.SPEAKING_LEVELS else "初中"


def transcribe(http: httpx.Client, db: Session, audio: Path, *, caller: str) -> str:
    """录音 → 英文文字。测试里整个换成假的。"""
    return asr.transcribe(http, db, audio, caller=caller).text.strip()


# ---- 发音：转出来的文字和期望句逐词对 ----


def _words(text: str) -> list[str]:
    return re.findall(r"[A-Za-z]+(?:'[A-Za-z]+)?|\d+", text)


def compare(expected: str, heard: str) -> tuple[list[dict], float]:
    """期望句每个词有没有说出来（不分大小写、不看标点），返回逐词结果和对上的比例。期望句为空返回 ([], 1)。"""
    want = _words(expected)
    if not want:
        return [], 1.0
    got = [w.lower() for w in _words(heard)]
    matcher = difflib.SequenceMatcher(a=[w.lower() for w in want], b=got, autojunk=False)
    ok = [False] * len(want)
    for block in matcher.get_matching_blocks():
        for i in range(block.a, block.a + block.size):
            ok[i] = True
    return [{"w": w, "ok": o} for w, o in zip(want, ok, strict=True)], sum(ok) / len(want)


# ---- 对话 ----

SYSTEM = """你是汉阳澍社区居民端「口语陪练」里的英语老师，正在陪一个中国小学生/初中生练英语口语。
场景：{title}（{title_en}）。你扮演：{role}。孩子的级别：{level}。这一课的目标：{goal}

规则：
- 你用简单、地道、适合这个级别的英文，在场景里扮好角色，和孩子一来一回地聊；每次只说 1～2 句，最后让孩子有话可接。
- 孩子说的话是语音转成的文字，可能有转写错误。指出孩子说错的地方（语法、用词、明显的发音导致的错词），给正确说法和一句简短的中文解释；没错就不要硬挑。
- 只聊这个场景和学英语，不聊恋爱、暴力、游戏充值等，不问孩子的真实姓名、学校、住址、电话；孩子偏题就友好地拉回场景。
- 不出现广告、商品、网址。
只输出一个 JSON 对象，不要别的文字：
{{"reply": "你在角色里说的下一句英文", "reply_zh": "这句的中文意思",
  "sample": "孩子接下来可以这样回答（一句简单英文）",
  "errors": [{{"wrong": "孩子说错的部分", "right": "正确说法", "why": "中文解释"}}],
  "better": "孩子这句话更好的完整说法（英文，没错就照抄孩子的话）",
  "score": 0到100的整数，按语法、用词、是否切题给分,
  "praise": "一句中文鼓励"}}"""


def system_prompt(scene: SpeakingScene, level: str) -> str:
    return SYSTEM.format(title=scene.title, title_en=scene.title_en, role=scene.role, level=level, goal=scene.goal)


@dataclass
class Reply:
    reply: str
    reply_zh: str
    sample: str
    errors: list[dict]
    better: str
    model_score: int
    praise: str
    blocked: bool = False


def history_of(practice: SpeakingPractice) -> list[dict]:
    """给模型的对话记录：角色说的是 assistant，孩子说的是 user；拦下的句子不给模型。"""
    out = []
    for t in practice.turns:
        if t.guard == "blocked":
            continue
        out.append({"role": "assistant" if t.role == "ai" else "user", "content": t.text})
    return out


async def reply(complete: Complete, practice: SpeakingPractice, said: str) -> Reply:
    """孩子说完一句 → 模型在角色里回一句、纠错、打分。模型的话命中内容安全词表就不显示（blocked）。"""
    messages = [
        {"role": "system", "content": system_prompt(practice.scene, practice.level)},
        *history_of(practice),
        {"role": "user", "content": said},
    ]
    data = parse_json((await complete(messages, [])).get("content") or "")
    text = str(data.get("reply") or "").strip()
    if not text:
        raise ModelError(f"口语陪练没有回复：{data}")
    errors = [
        {
            "wrong": str(e.get("wrong", ""))[:80],
            "right": str(e.get("right", ""))[:80],
            "why": str(e.get("why", ""))[:80],
        }
        for e in data.get("errors") or []
        if isinstance(e, dict) and e.get("right")
    ][:5]
    try:
        score = max(0, min(100, int(data.get("score", 0))))
    except (TypeError, ValueError):
        score = 0
    out = Reply(
        reply=text,
        reply_zh=str(data.get("reply_zh") or "").strip(),
        sample=str(data.get("sample") or "").strip(),
        errors=errors,
        better=str(data.get("better") or "").strip(),
        model_score=score,
        praise=str(data.get("praise") or "").strip(),
    )
    shown = " ".join(
        [out.reply, out.reply_zh, out.sample, out.better, out.praise, json.dumps(errors, ensure_ascii=False)]
    )
    if blocked_category(shown):
        out.blocked = True
    return out


def turn_score(match: float, has_expected: bool, model_score: int) -> int:
    """一句的分：有期望句时逐词对上的比例占一半、模型给的分占一半；没有期望句就用模型的分。"""
    return round(match * 50 + model_score / 2) if has_expected else model_score


def finish(practice: SpeakingPractice) -> None:
    """练完：各句平均分、分档。一句都没说的不打分。"""
    scores = [t.score for t in practice.turns if t.role == "child" and t.score is not None]
    practice.status = "done"
    if scores:
        practice.score = round(sum(scores) / len(scores))
        practice.band = rules.band_of(practice.score, rules.SPEAKING_BANDS)


BLOCK_REPLY = child_rules.BLOCK_REPLY
