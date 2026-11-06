"""开发模式专用：以企业成员的身份登录，和办公助手的会议录音演示页（DEV_MODE=0 时不挂载）。

企业端前端（A2-37）和手机号验证码登录（A2-39）做好之前，办公助手（A2-60、A2-61）用它验证：打开
`/api/dev/enterprise-login?member_id=900001`，页面把企业端令牌写进本地存储后跳到演示页 `/api/dev/office/demo`。
联调企业和成员见 backend/app/fixtures/data.toml。企业端接入时照 app/routers/office.py 的接口写，不要照搬演示页。
"""

import html
import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.enterprise import Member
from ..security import create_enterprise_token

DEV_ONLY = True  # main.py 只在 DEV_MODE=1 时挂载

router = APIRouter(prefix="/api/dev", tags=["开发模拟"])
TOKEN_KEY = "hys-enterprise-token"
DEMO = "/api/dev/office/demo"
PAGE = Path(__file__).with_name("dev_office_demo.html")


def js(value: str) -> str:
    """写进 <script> 里的字符串：转义 <，名字里带 </script> 也不会提前结束脚本。"""
    return json.dumps(value).replace("<", "\\u003c")


@router.get("/enterprise-login", response_class=HTMLResponse)
def enterprise_login(
    member_id: int = Query(description="启用中的企业成员编号，如联调成员 900001"),
    db: Session = Depends(get_db),
):
    member = db.get(Member, member_id)
    if not member or not member.active or not member.enterprise.active:
        raise HTTPException(404, f"没有启用中的企业成员 {member_id}：联调成员见 backend/app/fixtures/data.toml")
    token = create_enterprise_token(member.id, member.enterprise_id)
    who = f"{member.enterprise.name} · {member.name}"
    script = (
        f"localStorage.setItem({js(TOKEN_KEY)}, {js(token)});"
        f"localStorage.setItem({js(TOKEN_KEY + '-who')}, {js(who)});"
        f"location.replace({js(DEMO)});"
    )
    return (
        f"<!doctype html><meta charset=utf-8><title>以{html.escape(member.name)}登录</title><script>{script}</script>"
    )


@router.get("/office/demo", response_class=HTMLResponse)
def office_demo():
    return PAGE.read_text(encoding="utf-8")
