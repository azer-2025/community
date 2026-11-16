"""求职（A，D-136）：简历优化、模拟面试的提示词和结果解析，语音回答转文字。

- 简历优化：大模型按想找的方向给打分、几条建议和一份改写版本；改写只能用简历里有的经历，缺的用【】留空，不编。
- 模拟面试：开场按岗位（和居民的简历）出 rules.INTERVIEW_QUESTIONS 道题；每答一题点评一次（分数、点评、更好的答法），
  答完最后一题给总评。语音回答先转成文字（ai/asr.py），居民看过再交。
"""

import tempfile
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..ai import asr
from ..ai import client as ai
from ..models.career import CareerJob
from ..rules import career as rules
from .writing import json_reply


def _score(value) -> int:
    try:
        return max(0, min(rules.SCORE_MAX, round(float(value))))
    except (TypeError, ValueError):
        return 0


def _strs(value, limit: int = 6) -> list[str]:
    return [str(x).strip() for x in (value or []) if str(x).strip()][:limit] if isinstance(value, list) else []


# ---- 简历优化 ----

REVIEW_SYSTEM = f"""你是有经验的招聘顾问，帮社区居民看简历。{{target}}
只输出一个 JSON 对象，不要任何别的文字：
{{{{"score": 0～{rules.SCORE_MAX} 的整数（简历现在写得怎么样）, "summary": "一句话总体评价",
 "suggestions": [{{{{"title": "建议标题，十个字以内", "detail": "具体怎么改，一两句"}}}}],
 "rewritten": "改写后的完整简历，纯文字，分段：基本信息、求职意向、工作经历、技能、自我评价"}}}}
要求：
- 建议 3～6 条，先说最要紧的；说人话，居民可能没写过简历。
- 改写只用简历里有的事实，不编造公司、职位、年限、证书、数字；需要居民补的写成【补充：……】。
- 不写身份证号、具体住址这类隐私，有的话建议删掉。"""


def review_messages(resume: str, target: str) -> list[dict[str, str]]:
    aim = f"居民想找的方向：{target}。" if target else "居民没说想找什么方向，按简历本身看。"
    return [
        {"role": "system", "content": REVIEW_SYSTEM.format(target=aim)},
        {"role": "user", "content": resume},
    ]


def parse_review(reply: str) -> dict:
    data = json_reply(reply)
    suggestions = [
        {"title": str(s.get("title", "")).strip()[:20], "detail": str(s.get("detail", "")).strip()}
        for s in data.get("suggestions") or []
        if isinstance(s, dict) and (s.get("title") or s.get("detail"))
    ][:6]
    rewritten = str(data.get("rewritten") or "").strip()
    if not suggestions and not rewritten:
        raise ValueError("没有建议也没有改写")
    return {
        "score": _score(data.get("score")),
        "summary": str(data.get("summary") or "").strip()[:300],
        "suggestions": suggestions,
        "rewritten": rewritten[: rules.RESUME_MAX],
    }


# ---- 模拟面试 ----


def job_brief(job: CareerJob | None, title: str) -> str:
    if job is None:
        return f"岗位：{title}"
    kind = rules.PUBLISHER_KINDS.get(job.publisher_kind, "")
    work = rules.WORK_TYPES.get(job.work_type, "")
    return (
        f"岗位：{job.title}（{job.category}，{work}）\n用人方：{job.publisher}（{kind}，社区发布）\n"
        f"时间：{job.schedule or '面谈'}\n工作内容：{job.description}\n任职要求：{job.requirements}"
    )


def questions_messages(brief: str, resume: str) -> list[dict[str, str]]:
    system = (
        f"你是面试官，给应聘下面这个岗位的社区居民出 {rules.INTERVIEW_QUESTIONS} 道面试题。\n{brief}\n"
        "- 第一题请他做自我介绍，其余按岗位要求问：经历、做事方法、情景题、为什么想做这份工作，由浅入深。\n"
        "- 每题一句话，口语，像真的面试官在问。不问婚育、年龄、户籍这类和岗位无关的隐私。\n"
        '只输出一个 JSON 对象：{"questions": ["题目1", "题目2", ...]}'
    )
    user = f"应聘者的简历：\n{resume}" if resume else "应聘者没有提供简历。"
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def parse_questions(reply: str) -> list[str]:
    qs = _strs(json_reply(reply).get("questions"), rules.INTERVIEW_QUESTIONS)
    if len(qs) < rules.INTERVIEW_QUESTIONS:
        raise ValueError("题目不够")
    return qs


def answer_messages(brief: str, question: str, answer: str) -> list[dict[str, str]]:
    system = (
        f"你是面试官，正在模拟面试一位社区居民。\n{brief}\n"
        "给他对这道题的回答打分、点评，语气鼓励但说实话。\n"
        f'只输出一个 JSON 对象：{{"score": 0～{rules.SCORE_MAX} 的整数, "comment": "点评，两三句：哪里好、哪里不足", '
        '"better": "更好的答法要点，两三句"}'
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": f"题目：{question}\n回答：{answer}"}]


def parse_answer(reply: str) -> dict:
    data = json_reply(reply)
    comment = str(data.get("comment") or "").strip()
    if not comment:
        raise ValueError("没有点评")
    return {"score": _score(data.get("score")), "comment": comment, "better": str(data.get("better") or "").strip()}


def summary_messages(brief: str, turns: list[dict]) -> list[dict[str, str]]:
    qa = "\n\n".join(
        f"第 {i + 1} 题：{t['question']}\n回答：{t['answer']}\n单题得分：{t['score']}" for i, t in enumerate(turns)
    )
    system = (
        f"你是面试官，模拟面试结束了，给这位社区居民一个总评。\n{brief}\n"
        f'只输出一个 JSON 对象：{{"score": 0～{rules.SCORE_MAX} 的整数, "comment": "总评，三四句", '
        '"strengths": ["做得好的地方，2～3 条"], "improve": ["下次要改进的地方，2～3 条"]}'
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": qa}]


def parse_summary(reply: str, turns: list[dict]) -> tuple[int, dict]:
    data = json_reply(reply)
    avg = round(sum(t["score"] for t in turns) / len(turns)) if turns else 0
    score = _score(data["score"]) if "score" in data else avg
    return score, {
        "comment": str(data.get("comment") or "").strip(),
        "strengths": _strs(data.get("strengths"), 3),
        "improve": _strs(data.get("improve"), 3),
    }


# ---- 语音回答 ----


def transcribe(db: Session, data: bytes, filename: str, caller: str) -> str:
    """一段录音 → 文字。录音只放临时目录，识别完就删。"""
    if len(data) > rules.AUDIO_MAX_MB * 1024 * 1024:
        raise HTTPException(400, f"录音不能超过 {rules.AUDIO_MAX_MB} MB，说短一点")
    suffix = Path(filename or "voice.webm").suffix.lower()
    if suffix not in asr.AUDIO_SUFFIXES:
        suffix = ".webm"
    with tempfile.TemporaryDirectory() as tmp, ai.new_http() as http:
        path = Path(tmp) / f"voice{suffix}"
        path.write_bytes(data)
        try:
            text = asr.transcribe(http, db, path, caller=caller).text.strip()
        except Exception as e:
            raise HTTPException(502, "语音没听清，请再说一遍或打字回答") from e
    if not text:
        raise HTTPException(400, "没听到声音，请再说一遍")
    return text[: rules.ANSWER_MAX]
