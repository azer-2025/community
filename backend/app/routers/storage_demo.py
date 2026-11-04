"""开发模式专用：照片直传演示页（A1-49）。居民端（B，W3）和居民令牌（A3-05）做好之前，用它在手机上验证直传。

打开 /api/dev/storage/demo；用的是同一浏览器里后台登录的令牌，没登录先去后台登录。DEV_MODE=0 时不挂载。
居民端接入时照 docs/storage.md 的三步写，不要照搬这个页面。
"""

from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

DEV_ONLY = True  # main.py 只在 DEV_MODE=1 时挂载

router = APIRouter(prefix="/api/dev/storage", tags=["开发模拟"])

PAGE = Path(__file__).resolve().parent.parent / "storage" / "demo.html"


@router.get("/demo", response_class=HTMLResponse)
def demo_page():
    return PAGE.read_text(encoding="utf-8")
