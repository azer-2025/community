from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import booking, models  # noqa: F401  建表要先导入模型
from .config import WEB_DIST
from .db import Base, SessionLocal, engine
from .fulfil import FlowError
from .routers import (
    agents,
    assistant,
    auth,
    care,
    compute,
    dashboard,
    device,
    eco,
    emergency,
    evals,
    feedback,
    finance,
    growth,
    hubapi,
    kb,
    library,
    market,
    md,
    menu,
    message,
    onboard,
    partner,
    pricing,
    reports,
    risk,
    sat,
    service,
    tenants,
)
from .seed import seed_if_empty
from .seed_biz import seed_biz_if_empty


@asynccontextmanager
async def lifespan(_: FastAPI):
    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed_if_empty(db)
        seed_biz_if_empty(db)
        if booking.backfill_splits(db):  # 升级前已完成的单补记分润记录（D-230）
            db.commit()
    yield


app = FastAPI(title="汉阳澍 · 智能体运营平台", lifespan=lifespan)
for r in (
    auth,
    dashboard,
    agents,
    kb,
    risk,
    feedback,
    reports,
    library,
    tenants,
    emergency,
    assistant,
    service,
    onboard,
    finance,
    care,
    pricing,
    eco,
    hubapi,
    growth,
    market,
    sat,
    evals,
    compute,
    device,
    message,
    md,
    menu,
    partner,
):
    app.include_router(r.router)


@app.exception_handler(FlowError)
def flow_error(_: Request, e: FlowError):
    """业务规则不允许的操作：400 + 中文原因"""
    return JSONResponse({"detail": str(e)}, status_code=400)


@app.get("/api/health")
def health():
    return {"ok": True}


if WEB_DIST.is_dir():
    app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        file = WEB_DIST / path
        if path and file.is_file() and WEB_DIST in file.resolve().parents:
            return FileResponse(file)
        return FileResponse(WEB_DIST / "index.html")
