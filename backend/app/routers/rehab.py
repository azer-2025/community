"""康复训练（A，D-133）：居民端接口，用居民会话令牌。方案库、选方案开始练、打卡（做了哪些动作、疼痛评分）、
进度日历和完成率、给康复师看（文字摘要 + 只读链接）。规则见 docs/rules/rehab.md。

`GET /api/rehab/share/{token}` 是给康复师打开的只读页面，不用登录，靠链接里的随机令牌，过期或收回后打不开。
"""

from fastapi import APIRouter, Depends
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import rehab as rules
from ..serial.rehab import DISCLAIMER, plan_out, program_out, session_out, share_out, share_page
from ..services import rehab as svc

router = APIRouter(prefix="/api/rehab", tags=["康复训练"])


@router.get("/programs")
def programs(me: Resident = Depends(current_resident)):
    """方案库。"""
    return {
        "programs": [program_out(k, full=False) for k in rules.PROGRAMS],
        "disclaimer": DISCLAIMER,
    }


@router.get("/programs/{key}")
def program_detail(key: str, me: Resident = Depends(current_resident)):
    svc.program(key)
    return {**program_out(key), "disclaimer": DISCLAIMER}


@router.get("/plan")
def plan(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """在练的方案和进度；没选方案时 plan 是空。"""
    current = svc.current(db, me)
    if current is None:
        return {"plan": None, "disclaimer": DISCLAIMER}
    recent = svc.sessions(db, current)[-10:]
    return {
        "plan": plan_out(current),
        "progress": svc.progress(db, current),
        "recent": [session_out(r, current.program) for r in reversed(recent)],
        "pain_levels": [{"max": top, "name": name} for top, name in rules.PAIN_LEVELS],
        "pain_stop": rules.PAIN_STOP,
        "disclaimer": DISCLAIMER,
    }


class StartIn(BaseModel):
    program: str = Field(description="方案代码（rules.PROGRAMS）")
    note: str = Field("", max_length=200, description="手术 / 发病情况，给康复师看")


@router.post("/plan", status_code=201)
def start(body: StartIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """开始一个方案；在练别的就先停掉。"""
    return plan_out(svc.start(db, me, body.program, body.note))


@router.post("/plan/stop", status_code=204)
def stop(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.stop(db, me)


class DoneIn(BaseModel):
    key: str
    sets: int


class SessionIn(BaseModel):
    exercises: list[DoneIn] = Field(description="做了哪些动作、各做了几组")
    seconds: int = Field(0, ge=0, description="练了多少秒（页面计时）")
    pain: int = Field(description="练完疼几分，0～10")
    note: str = Field("", max_length=200)


@router.post("/sessions", status_code=201)
def log(body: SessionIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """打卡一次；疼到 rules.PAIN_STOP 分及以上的回 stop=true，页面提示先停练、联系康复师。"""
    row = svc.log(db, me, [d.model_dump() for d in body.exercises], body.seconds, body.pain, body.note)
    current = svc.current_or_404(db, me)
    return {
        "session": session_out(row, current.program),
        "pain_text": svc.pain_text(row.pain),
        "stop": row.pain >= rules.PAIN_STOP,
        "progress": svc.progress(db, current),
    }


@router.post("/share", status_code=201)
def share(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """给康复师看：一段文字摘要（可以直接复制发微信）和一个只读链接。"""
    current = svc.current_or_404(db, me)
    row = svc.share(db, me)
    return {**share_out(row), "summary": svc.summary(db, me, current), "days": rules.SHARE_DAYS}


@router.get("/shares")
def shares(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    current = svc.current(db, me)
    return [share_out(s) for s in svc.shares(db, current)] if current else []


@router.delete("/shares/{share_id}", status_code=204)
def revoke(share_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """收回分享：链接马上打不开。"""
    svc.revoke(db, me, share_id)


@router.get("/share/{token}", response_class=HTMLResponse, include_in_schema=False)
def share_view(token: str, db: Session = Depends(get_db)):
    """康复师打开的只读页面（不用登录）。"""
    current, who = svc.shared(db, token)
    return HTMLResponse(share_page(svc.summary(db, who, current)))
