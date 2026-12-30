from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import errors, routers
from .autoload import submodules
from .config import (
    ADMIN_DIST,
    DEV_MODE,
    JOBS_ENABLED,
    MERCHANT_ADMIN_DIST,
    MERCHANT_DIST,
    PAYMENT_CHANNEL,
    RESIDENT_DIST,
    RESIDENT_NATIVE_WEB_ENABLED,
    SEED_DEMO_DATA,
)
from .db import SessionLocal
from .deps import service_caller
from .schema import ensure_up_to_date
from .services import album, enterprise_kb, jobs, office


@asynccontextmanager
async def lifespan(_: FastAPI):
    # 表结构由迁移建（python -m alembic upgrade head），这里只检查版本，不一致就拒绝启动
    ensure_up_to_date()
    if DEV_MODE and SEED_DEMO_DATA:
        from .seed import seed_if_empty
        from .services import (
            community_demo,  # noqa: F401  登记定时任务：演示活动/达人保鲜（D-264、D-314）
            shop_demo,  # noqa: F401  登记定时任务：演示商户的数据跟着日期补到今天（D-227）
        )
        from .timeutil import utcnow

        with SessionLocal() as db:
            seed_if_empty(db)
            community_demo.ensure_listings(db, utcnow())
    # 办公助手的会议录音（转码、转写）、企业知识库的文档（解析）在后台线程里做，上次没做完的接着做
    office.resume_unfinished()
    enterprise_kb.resume_unfinished()
    album.resume_unfinished()  # 相册照片的人脸识别、场景标签（A3-31、A3-33）
    if JOBS_ENABLED:
        jobs.start()  # 定时任务（A4-25）：各功能在 services/<域>.py 里用 @jobs.every / @jobs.daily 注册
    yield
    jobs.stop()


app = FastAPI(title="汉阳澍数字社区 · 中台接口", version="0.1.0", lifespan=lifespan)
errors.install(app)  # 出错统一返回 {code, message, detail}（A3-09，docs/resident-api.md）
if RESIDENT_NATIVE_WEB_ENABLED:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["https://hys-resident.localhost", "capacitor://hys-resident.localhost"],
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition", "Retry-After", "X-Points-Spent", "X-Points-Balance"],
    )

# 接口按功能域一个文件（routers/<域>.py），新增域只加文件，不改这里。模块里可以有两个路由：
# - router：后台和各端用的接口，账号鉴权写在各接口上；
# - internal：给 MCP 网关和业务 MCP 调的内部接口，统一挂在 /api/internal 下，只认服务令牌（A2-07）。
# 标了 DEV_ONLY 的（开发模拟接口）只在开发模式挂载。
INTERNAL_PREFIX = "/api/internal"
for module in submodules(routers.__name__, routers.__path__):
    if getattr(module, "DEV_ONLY", False) and not DEV_MODE:
        continue
    router, internal = getattr(module, "router", None), getattr(module, "internal", None)
    if router is None and internal is None:
        raise RuntimeError(f"{module.__name__} 里没有 router 也没有 internal")
    if router is not None:
        app.include_router(router)
    if internal is not None:
        app.include_router(internal, prefix=INTERNAL_PREFIX, dependencies=[Depends(service_caller)])


@app.get("/api/health")
def health():
    return {
        "ok": True,
        "dev_mode": DEV_MODE,
        "demo_data": DEV_MODE and SEED_DEMO_DATA,
        "payment_channel": PAYMENT_CHANNEL,
    }


# 前端托管的缓存策略（D-249 部署踩过）：index.html 必须每次回源校验，
# 否则浏览器按启发式缓存一直用旧 HTML，而旧 HTML 指向旧 JS 哈希，部署了看不见新东西。
# 构建产物带内容哈希，可以长期缓存。
INDEX_HEADERS = {"Cache-Control": "no-cache, must-revalidate"}
ASSET_HEADERS = {"Cache-Control": "public, max-age=31536000, immutable"}


def cache_headers(path: str) -> dict[str, str]:
    return ASSET_HEADERS if path.startswith("assets/") else INDEX_HEADERS


# 构建好的居民端（web/resident/dist，A3-01）挂在 /r/ 下，手机直接打开；要写在后台的兜底路由之前。
# 构建时 base 是 /r/，静态文件在 /r/assets/；其余地址是居民端的前端路由，回落到居民端的 index.html
@app.get("/MP_verify_AvNoSlhWmJSq9aA1.txt", include_in_schema=False)
@app.get("/MP_verify_AvNoSlhWmJSq9aA1.txt", include_in_schema=False)
@app.get("/r/MP_verify_AvNoSlhWmJSq9aA1.txt", include_in_schema=False)
def wechat_mp_verify():
    return PlainTextResponse("AvNoSlhWmJSq9aA1")


if RESIDENT_DIST.is_dir():

    @app.get("/r", include_in_schema=False)
    def resident_root():
        return RedirectResponse("/r/")

    @app.get("/r/{path:path}", include_in_schema=False)
    def resident_spa(path: str):
        file = RESIDENT_DIST / path
        if path and file.is_file() and RESIDENT_DIST in file.resolve().parents:
            # Windows 的系统 MIME 映射可能把 .js 当作 text/plain，浏览器会拒绝加载 ES 模块。
            return FileResponse(
                file,
                media_type="text/javascript" if file.suffix == ".js" else None,
                headers=cache_headers(path),
            )
        return FileResponse(RESIDENT_DIST / "index.html", headers=INDEX_HEADERS)


# 构建好的商户端（web/merchant/dist，D-215）挂在 /m/ 下，和居民端一样：构建时 base 是 /m/，其余地址回落到商户端的 index.html
if MERCHANT_DIST.is_dir():

    @app.get("/m", include_in_schema=False)
    def merchant_root():
        return RedirectResponse("/m/")

    @app.get("/m/{path:path}", include_in_schema=False)
    def merchant_spa(path: str):
        file = MERCHANT_DIST / path
        if path and file.is_file() and MERCHANT_DIST in file.resolve().parents:
            return FileResponse(file, headers=cache_headers(path))
        return FileResponse(MERCHANT_DIST / "index.html", headers=INDEX_HEADERS)


# 构建好的商户端后台（web/merchant-admin/dist）挂在 /ma/ 下，PC 浏览器用；前端路由回落到它自己的 index.html
if MERCHANT_ADMIN_DIST.is_dir():

    @app.get("/ma", include_in_schema=False)
    def merchant_admin_root():
        return RedirectResponse("/ma/")

    @app.get("/ma/{path:path}", include_in_schema=False)
    def merchant_admin_spa(path: str):
        file = MERCHANT_ADMIN_DIST / path
        if path and file.is_file() and MERCHANT_ADMIN_DIST in file.resolve().parents:
            return FileResponse(
                file,
                media_type="text/javascript" if file.suffix == ".js" else None,
                headers=cache_headers(path),
            )
        return FileResponse(MERCHANT_ADMIN_DIST / "index.html", headers=INDEX_HEADERS)


# 构建好的管理后台（web/admin/dist）挂在 /admin/ 下；主域名根路径 / 直接进入居民端 App（/r/demo/）
if ADMIN_DIST.is_dir():

    @app.get("/admin", include_in_schema=False)
    def admin_root():
        return RedirectResponse("/admin/")

    @app.get("/admin/{path:path}", include_in_schema=False)
    def admin_spa(path: str):
        file = ADMIN_DIST / path
        if path and file.is_file() and ADMIN_DIST in file.resolve().parents:
            return FileResponse(
                file,
                media_type="text/javascript" if file.suffix == ".js" else None,
                headers=cache_headers(path),
            )
        return FileResponse(ADMIN_DIST / "index.html", headers=INDEX_HEADERS)


@app.get("/", include_in_schema=False)
def app_root():
    return RedirectResponse("/r/demo/")
