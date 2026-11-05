"""开发模式专用：以某位居民的身份打开居民端（DEV_MODE=0 时不挂载）。

公众号授权和居民令牌（A3-02～A3-06）做好之前，居民端的服务（如相册）只能这样验证。打开
`/api/dev/resident-login?resident_id=900001&next=/r/s/album/`，页面把居民令牌写进居民端的本地存储
（键和 web/resident/src/api/client.ts 的 tokenStore 一致）后跳到 next。要用同一个地址打开居民端：本地是
`npm run dev` 的 http://127.0.0.1:5174（/api 转发到中台）。联调居民见 backend/app/fixtures/data.toml。
"""

import json

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..models.houses import Resident
from ..security import create_resident_token

DEV_ONLY = True  # main.py 只在 DEV_MODE=1 时挂载

router = APIRouter(prefix="/api/dev", tags=["开发模拟"])
TOKEN_KEY = "hys-resident-token"


def js(value: str) -> str:
    """写进 <script> 里的字符串：转义 <，next 里带 </script> 也不会提前结束脚本。"""
    return json.dumps(value).replace("<", "\\u003c")


@router.get("/resident-login", response_class=HTMLResponse)
def resident_login(
    resident_id: int = Query(description="已在居民端绑定（activated）的居民编号，如联调居民 900001"),
    next: str = Query("/r/", description="登录后打开的居民端页面，只能是 /r/ 下的地址"),
    db: Session = Depends(get_db),
):
    resident = db.get(Resident, resident_id)
    if not resident or not resident.activated:
        raise HTTPException(404, f"没有已绑定的居民 {resident_id}：联调居民见 backend/app/fixtures/data.toml")
    if not next.startswith("/r/"):
        raise HTTPException(400, "next 只能是居民端 /r/ 下的地址")
    token = create_resident_token(resident.id, resident.house_id)
    script = f"localStorage.setItem({js(TOKEN_KEY)}, {js(token)}); location.replace({js(next)});"
    return f"<!doctype html><meta charset=utf-8><title>以{resident.name}登录</title><script>{script}</script>"
