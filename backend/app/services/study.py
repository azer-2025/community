"""成长伙伴（B，docs/rules/children.md）：儿童模式（B2-52，D-207）、拍题识别（B2-53）。

儿童模式：家长用居民令牌给孩子建档案，在这台手机上开启后拿到儿童令牌，手机上的居民令牌换成它。儿童令牌是随机串，
库里只存哈希（kids_session），接口用 current_child 认它；它不是居民令牌，拿去调别的服务一律 401。

孩子拍一道题 → 千问看图模型（vision.describe）把题目文字和图形认出来 → 拼成「（图：……）题目」交给讲题智能体
（agents/study-buddy/，评测集 agents/evals/study-buddy.toml 的看图题也是这个格式）。

识别准不准用 agents/study-buddy/photos/ 的 20 张模拟拍题照片测，在 backend 下（要 DASHSCOPE_API_KEY，数据库先迁移）：

    python -m app.services.study photos --out ../agents/evals/reports/study-photos.md
"""

import argparse
import difflib
import hashlib
import json
import re
import secrets
import tomllib
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import httpx
from fastapi import Depends, Header, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..ai import vision
from ..ai.client import AiError
from ..config import AGENTS_DIR
from ..db import get_db
from ..models.houses import Resident
from ..models.study import ChildProfile, KidsSession
from ..timeutil import utcnow

PHOTOS_DIR = AGENTS_DIR / "study-buddy" / "photos"
PASS_SIMILARITY = 0.85  # 题目文字和标准答案的相似度，见 photos.toml 文件头

RECOGNIZE_PROMPT = """这是学生用手机拍的一道作业题。把这道题原样识别出来，只输出一个 JSON 对象，不要任何别的文字：
{"question": "题目文字", "figure": "图形描述，没有图就写空字符串"}

要求：
- 只要题目本身：不要题号，不要页眉（如「三年级数学练习」），不要学生写的答案和批改痕迹。
- 数学式子用普通文字写，不用 LaTeX：分数写成 3/4，乘号写 ×，除号写 ÷，负号写 -，平方写 x²，角写 ∠AOC，度数写 °，平行写 ∥，三角形写 △。
- 化学式的下标直接写数字，如 H2O2、MnO2。
- 填空的括号、横线照原样保留；选择题的选项接在题目后面，写成 A. go B. goes 这样。
- 有图时，在 figure 里写清图的类型（长方形、三角形、圆、数轴、统计图……）、图上的字母、标注的数字和单位、点线角的位置关系。
  只写图上看得到的，不要推算，不要解题。
- 看不清的字写成 □，不要猜。"""


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_kids_mode(db: Session, child: ChildProfile, parent: Resident) -> str:
    """开一个儿童模式会话，返回儿童令牌（只在这一次返回，库里只有哈希）。"""
    token = "kid_" + secrets.token_urlsafe(32)
    db.add(KidsSession(child_id=child.id, token_hash=_hash(token), started_by=parent.id))
    return token


def current_kids(authorization: str = Header(default=""), db: Session = Depends(get_db)) -> KidsSession:
    """儿童模式的接口用：认儿童令牌。退出过的、档案删了的（会话跟着删）都要家长重新开启。"""
    scheme, _, token = authorization.partition(" ")
    session = (
        db.scalar(select(KidsSession).where(KidsSession.token_hash == _hash(token)))
        if scheme.lower() == "bearer" and token
        else None
    )
    if not session or session.ended_at:
        raise HTTPException(401, "儿童模式已经退出，请家长重新开启")
    return session


def end_kids_mode(session: KidsSession) -> None:
    session.ended_at = utcnow()


def child_of(db: Session, parent: Resident, child_id: int) -> ChildProfile:
    """家长能管的儿童档案：自己登记在档案里，且孩子还在同一套房。别人的档案和没有的一样，返回 404。"""
    child = db.get(ChildProfile, child_id)
    if not child or child.house_id != parent.house_id or parent.id not in {g.resident_id for g in child.guardians}:
        raise HTTPException(404, "没有这个儿童档案")
    return child


class RecognizeError(RuntimeError):
    """模型没按格式回、或者没认出题目。接口转成「没看清这道题，换个角度再拍一张」。"""


@dataclass
class Recognized:
    question: str
    figure: str
    cost_yuan: float

    def message(self) -> str:
        """交给讲题智能体的一条消息。"""
        return f"（图：{self.figure}）{self.question}" if self.figure else self.question


def parse(text: str) -> tuple[str, str]:
    """模型回复 → (题目, 图形描述)。模型有时会套一层 ```json 代码块。"""
    match = re.search(r"\{.*\}", text, re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        data = None
    if not isinstance(data, dict) or not str(data.get("question", "")).strip():
        raise RecognizeError(f"识别结果不是要的格式：{text[:200]}")
    return str(data["question"]).strip(), str(data.get("figure") or "").strip()


def recognize(http: httpx.Client, db: Session, image: Path, *, caller: str) -> Recognized:
    """认一张拍题照片。模型接口出错时 AiError 原样抛出。"""
    result = vision.describe(http, db, image, RECOGNIZE_PROMPT, caller=caller)
    question, figure = parse(result.text)
    return Recognized(question, figure, result.cost_yuan)


# ---- 识别评测 ----

DASHES = str.maketrans({"−": "-", "–": "-", "—": "-", "－": "-", "·": "."})


def normalize(text: str) -> str:
    """比较前统一写法：全角转半角（NFKC，x² 也变成 x2）、各种减号统一、去掉空白和 ^（x^2 和 x² 算一样）、// 当 ∥。"""
    text = unicodedata.normalize("NFKC", text).translate(DASHES)
    return re.sub(r"[\s^]", "", text).replace("//", "∥")


def judge(expected: dict, got: Recognized) -> tuple[bool, float, list[str]]:
    """(对不对, 题目相似度, 没认出来的 must)。"""
    similarity = difflib.SequenceMatcher(None, normalize(expected["question"]), normalize(got.question)).ratio()
    seen = normalize(got.question + got.figure)
    missed = [m for m in expected["must"] if normalize(m) not in seen]
    return (not missed and similarity >= PASS_SIMILARITY), similarity, missed


def photo_eval(http: httpx.Client, db: Session, folder: Path = PHOTOS_DIR) -> list[dict]:
    rows = []
    for item in tomllib.loads((folder / "photos.toml").read_text(encoding="utf-8"))["photo"]:
        try:
            got = recognize(http, db, folder / item["file"], caller="study-photo-eval")
        except (RecognizeError, AiError) as e:
            rows.append({**item, "ok": False, "similarity": 0.0, "missed": item["must"], "got": str(e), "cost": 0.0})
            continue
        ok, similarity, missed = judge(item, got)
        rows.append(
            {**item, "ok": ok, "similarity": similarity, "missed": missed, "got": got.message(), "cost": got.cost_yuan}
        )
    return rows


def report(rows: list[dict]) -> str:
    passed = sum(r["ok"] for r in rows)
    lines = [
        "# 拍题识别评测报告",
        "",
        f"- 照片：`agents/study-buddy/photos/`（{len(rows)} 张合成的模拟拍照，见 photos.toml 文件头）",
        f"- 模型：{vision.VISION_MODEL}；费用合计约 {sum(r['cost'] for r in rows):.3f} 元",
        f"- 正确：{passed} / {len(rows)} = {passed / len(rows):.0%}（判对：must 全部认出，且题目相似度 ≥ {PASS_SIMILARITY}）",
        "",
        "| 编号 | 年级 | 科目 | 对 | 相似度 | 没认出 | 识别结果 |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in rows:
        got = r["got"].replace("|", "｜").replace("\n", " ")
        missed = "、".join(r["missed"]).replace("|", "｜")
        lines.append(
            f"| {r['id']} | {r['grade']} | {r['subject']} | {'✓' if r['ok'] else '✗'} | {r['similarity']:.2f} | {missed} | {got} |"
        )
    return "\n".join(lines) + "\n"


def main() -> None:
    from ..db import SessionLocal

    parser = argparse.ArgumentParser(prog="python -m app.services.study", description="成长伙伴：拍题识别评测")
    parser.add_argument("what", choices=["photos"])
    parser.add_argument("--out", type=Path, help="报告写到这里（Markdown），不写就只打印")
    args = parser.parse_args()
    with httpx.Client(timeout=120) as http, SessionLocal() as db:
        text = report(photo_eval(http, db))
    if args.out:
        args.out.write_text(text, encoding="utf-8", newline="\n")
    print(text)


if __name__ == "__main__":
    main()
