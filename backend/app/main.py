from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import ADMIN_DIST, DEV_MODE
from .db import SessionLocal
from .routers import (
    alerts,
    audit,
    auth,
    dashboard,
    elders,
    export,
    handoffs,
    houses,
    meta,
    notices,
    staff,
    tickets,
    workers,
)
from .schema import ensure_up_to_date


@asynccontextmanager
async def lifespan(_: FastAPI):
    # 表结构由迁移建（python -m alembic upgrade head），这里只检查版本，不一致就拒绝启动
    ensure_up_to_date()
    if DEV_MODE:
        from .seed import seed_if_empty

        with SessionLocal() as db:
            seed_if_empty(db)
    yield


app = FastAPI(title="汉阳澍数字社区 · 中台接口", version="0.1.0", lifespan=lifespan)

for module in (
    auth,
    meta,
    dashboard,
    tickets,
    workers,
    houses,
    notices,
    alerts,
    elders,
    handoffs,
    audit,
    export,
    staff,
):
    app.include_router(module.router)

if DEV_MODE:
    from .routers import dev

    app.include_router(dev.router)


@app.get("/api/health")
def health():
    return {"ok": True, "dev_mode": DEV_MODE}


# 构建好的管理后台（web/admin/dist）由这里直接托管，前端路由统一回落到 index.html
if ADMIN_DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=ADMIN_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404, "接口不存在")
        file = ADMIN_DIST / path
        if path and file.is_file() and ADMIN_DIST in file.resolve().parents:
            return FileResponse(file)
        return FileResponse(ADMIN_DIST / "index.html")
