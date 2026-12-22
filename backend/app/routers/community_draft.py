"""一句话生成草稿（D-259）：只返回表单字段，不写库。"""

import time

import httpx
from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from ..deps import current_resident
from ..models.houses import Resident
from ..services import community_draft as svc
from ..services.resident_points import charge

router = APIRouter(prefix="/api/community/draft", tags=["社区草稿"])


class DraftIn(BaseModel):
    kind: str = Field(pattern="^(item|activity)$")
    text: str = Field(min_length=2, max_length=300)
    ai: bool = Field(default=False, description="true 时才让模型重写，默认规则秒回")


class PolishIn(BaseModel):
    kind: str = Field(default="item", pattern="^(item|house|activity)$")
    title: str = Field(default="", max_length=40)
    description: str = Field(default="", max_length=400)
    text: str = Field(default="", max_length=300)


@router.get("/status")
async def model_status(_: Resident = Depends(current_resident)):
    """模型是否可用（D-306）：只回布尔值和探测结果，不回密钥。"""
    from ..config import DEEPSEEK_BASE_URL, DEEPSEEK_MODEL, DEV_MODE, ICTREK_API_KEY

    out = {
        "has_key": bool(ICTREK_API_KEY),
        "base_url": DEEPSEEK_BASE_URL,
        "model": DEEPSEEK_MODEL,
        "dev_mode": DEV_MODE,
        "probe": None,
    }
    if not ICTREK_API_KEY:
        return out
    started = time.monotonic()
    try:
        async with httpx.AsyncClient(timeout=6) as http:
            res = await http.get(f"{DEEPSEEK_BASE_URL}/models", headers={"Authorization": f"Bearer {ICTREK_API_KEY}"})
        out["probe"] = {"status": res.status_code, "ms": int((time.monotonic() - started) * 1000)}
    except Exception as exc:  # noqa: BLE001 - 探测失败就是不可用
        out["probe"] = {"error": f"{type(exc).__name__}: {exc}"[:160], "ms": int((time.monotonic() - started) * 1000)}
    return out


@router.post("/polish")
async def polish(request: Request, response: Response, body: PolishIn, me: Resident = Depends(current_resident)):
    """把标题/描述润色得更好读（D-302）。"""
    with charge(request, response, me, "item_polish", bool(svc.DEEPSEEK_API_KEY)) as state:
        async with httpx.AsyncClient(timeout=45) as http:
            result = await svc.polish(http, body.kind, body.title, body.description, body.text)
        state["skip"] = result.get("source") != "ai"
        return result


@router.post("")
async def draft(request: Request, response: Response, body: DraftIn, me: Resident = Depends(current_resident)):
    """把一句话变成表单字段；居民改完自己发布，接口不落库。"""
    with charge(request, response, me, "draft", svc.needs_model(body.kind, body.text, body.ai)) as state:
        async with httpx.AsyncClient(timeout=8) as http:
            result = await svc.parse(http, body.kind, body.text, use_ai=body.ai)
        state["skip"] = result.get("source") != "ai"
        return result
