"""一句话生成草稿（D-259）：只返回表单字段，不写库。"""

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..deps import current_resident
from ..models.houses import Resident
from ..services import community_draft as svc

router = APIRouter(prefix="/api/community/draft", tags=["社区草稿"])


class DraftIn(BaseModel):
    kind: str = Field(pattern="^(item|activity)$")
    text: str = Field(min_length=2, max_length=300)


class PolishIn(BaseModel):
    kind: str = Field(default="item", pattern="^(item|house|activity)$")
    title: str = Field(default="", max_length=40)
    description: str = Field(default="", max_length=400)
    text: str = Field(default="", max_length=300)


@router.post("/polish")
async def polish(body: PolishIn, _: Resident = Depends(current_resident)):
    """把标题/描述润色得更好读（D-302）。"""
    async with httpx.AsyncClient(timeout=25) as http:
        return await svc.polish(http, body.kind, body.title, body.description, body.text)


@router.post("")
async def draft(body: DraftIn, _: Resident = Depends(current_resident)):
    """把一句话变成表单字段；居民改完自己发布，接口不落库。"""
    async with httpx.AsyncClient(timeout=25) as http:
        return await svc.parse(http, body.kind, body.text)
