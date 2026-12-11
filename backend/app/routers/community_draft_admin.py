"""后台的一句话填表（D-259）：物业发活动时把一句话变成表单字段。"""

import httpx
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from ..deps import require
from ..models.staff import Staff
from ..services import community_draft as svc

router = APIRouter(prefix="/api/community/draft-admin", tags=["社区草稿（后台）"])
managers = require("manager")


class DraftIn(BaseModel):
    kind: str = Field(pattern="^(item|activity)$")
    text: str = Field(min_length=2, max_length=300)


@router.post("")
async def draft(body: DraftIn, _: Staff = Depends(managers)):
    """只填表，不写库；物业改完自己保存。"""
    async with httpx.AsyncClient(timeout=8) as http:
        return await svc.parse(http, body.kind, body.text)
