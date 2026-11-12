"""心理陪伴（D-134）：居民端接口，用居民会话令牌。规则见 docs/rules/mind.md。

倾诉（关键词 + 模型识别高风险，高风险返回援助热线）、PHQ-9 / GAD-7 测评、转专业咨询师。
倾诉和测评只有本人看得到，DELETE /records 一键删掉。
"""

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.mind import MindReferral, MindTest, MindTurn
from ..rules import mind as rules
from ..serial.mind import referral_out, test_out, turn_out
from ..services import mind as service

router = APIRouter(prefix="/api/mind", tags=["心理陪伴"])


@router.get("/meta")
def meta(_: Resident = Depends(current_resident)):
    """量表题目、选项、热线：页面照着画。"""
    return {
        "hotlines": service.hotlines(),
        "options": list(rules.OPTIONS),
        "scales": [{"key": k, "name": n, "questions": list(rules.QUESTIONS[k])} for k, n in rules.SCALES.items()],
        "risks": rules.RISKS,
    }


@router.get("/home")
def home(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """首页：最近一次测评、聊了几句、正在进行的转介。"""
    last = db.scalar(select(MindTest).where(MindTest.resident_id == me.id).order_by(MindTest.id.desc()))
    referral = db.scalar(
        select(MindReferral)
        .where(MindReferral.resident_id == me.id, MindReferral.status != "closed")
        .order_by(MindReferral.id.desc())
    )
    count = len(db.scalars(select(MindTurn.id).where(MindTurn.resident_id == me.id, MindTurn.role == "user")).all())
    return {
        "last_test": test_out(last) if last else None,
        "talks": count,
        "referral": referral_out(referral) if referral else None,
        "hotlines": service.hotlines(),
    }


# ---- 倾诉 ----


@router.get("/turns")
def turns(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(select(MindTurn).where(MindTurn.resident_id == me.id).order_by(MindTurn.id.desc()).limit(60))
    return [turn_out(t) for t in reversed(rows.all())]


class ChatIn(BaseModel):
    text: str = Field(max_length=rules.CHAT_TEXT_MAX * 2)


@router.post("/chat")
async def chat(body: ChatIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """说一句 → 回一句（几秒）。risk=high 时返回热线，页面立即显示、提供转专业咨询师。"""
    mine, ai = await service.chat(db, me, body.text)
    high = mine.risk == "high"
    return {
        "turns": [turn_out(mine), turn_out(ai)],
        "risk": mine.risk,
        "hotlines": service.hotlines() if high else [],
        "refer": mine.risk in ("high", "attention"),
    }


@router.delete("/records", status_code=204)
def delete_records(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """一键删除我的全部倾诉和测评记录（转介记录留着，咨询师要联系）。"""
    db.execute(delete(MindTurn).where(MindTurn.resident_id == me.id))
    db.execute(delete(MindTest).where(MindTest.resident_id == me.id))
    db.commit()
    return Response(status_code=204)


# ---- 测评 ----


class TestIn(BaseModel):
    scale: str
    answers: list[int]


@router.post("/tests")
def take_test(body: TestIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """交一份量表：算总分、分级、给建议；PHQ-9 第 9 题选了 0 以外的按高风险，返回热线。"""
    score, level, high = service.score(body.scale, body.answers)
    row = MindTest(resident_id=me.id, scale=body.scale, answers=body.answers, score=score, level=level, high_risk=high)
    db.add(row)
    db.commit()
    return {**test_out(row), "hotlines": service.hotlines() if high else []}


@router.get("/tests")
def tests(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(select(MindTest).where(MindTest.resident_id == me.id).order_by(MindTest.id.desc()).limit(30))
    return [test_out(t) for t in rows]


@router.get("/tests/{test_id}")
def test_detail(test_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row = db.get(MindTest, test_id)
    if row is None or row.resident_id != me.id:
        raise HTTPException(404, "没有这次测评")
    return {**test_out(row), "hotlines": service.hotlines() if row.high_risk else []}


# ---- 转专业咨询师 ----


class ReferralIn(BaseModel):
    source: str = "self"
    phone: str = Field(min_length=1, max_length=20)
    prefer: str = Field("", max_length=60)
    note: str = Field("", max_length=500)


@router.post("/referrals")
def refer(body: ReferralIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """转专业咨询师：建一条转介记录，咨询师按留的电话联系。已经有一条没结束的就不重复建。"""
    if body.source not in rules.REFERRAL_FROM:
        raise HTTPException(400, "来源不对")
    phone = body.phone.strip()
    if not phone.isdigit() or not 7 <= len(phone) <= 12:
        raise HTTPException(400, "请留一个能打通的电话")
    open_one = db.scalar(
        select(MindReferral).where(MindReferral.resident_id == me.id, MindReferral.status == "pending")
    )
    if open_one:
        raise HTTPException(409, "已经帮您转过了，咨询师会尽快联系您")
    row = MindReferral(
        resident_id=me.id, source=body.source, phone=phone, prefer=body.prefer.strip(), note=body.note.strip()
    )
    db.add(row)
    db.commit()
    return referral_out(row)


@router.get("/referrals")
def referrals(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(select(MindReferral).where(MindReferral.resident_id == me.id).order_by(MindReferral.id.desc()))
    return [referral_out(r) for r in rows]
