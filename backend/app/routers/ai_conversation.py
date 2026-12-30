"""居民 AI 会话。"""

import json
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from ..ai import pricing
from ..config import ICTREK_MODEL
from ..db import get_db
from ..deps import current_resident
from ..models.ai import AiCall
from ..models.ai_conversation import AiConversation, AiConversationMessage
from ..models.houses import Resident
from ..rules import ai_conversation as rules
from ..services import ai_conversation as service
from ..services import butler_tools
from ..services.resident_points import charge
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/ai/conversations", tags=["AI 会话"])
LLM_TIMEOUT = 90


async def _complete(
    messages: list[dict[str, str]],
    *,
    tool_runner: service.ToolRunner | None = None,
    lang: str = "zh",
) -> dict:
    async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
        return await service.complete(http, messages, tool_runner=tool_runner, lang=lang)


def conversation_out(row: AiConversation) -> dict:
    return {
        "id": row.id,
        "title": row.title,
        "created_at": iso(row.created_at),
        "updated_at": iso(row.updated_at),
    }


def message_out(row: AiConversationMessage) -> dict:
    return {"id": row.id, "role": row.role, "content": row.content, "created_at": iso(row.created_at)}


def owned(db: Session, me: Resident, conversation_id: int) -> AiConversation:
    row = db.scalar(
        select(AiConversation)
        .where(AiConversation.id == conversation_id, AiConversation.resident_id == me.id)
        .options(selectinload(AiConversation.messages))
    )
    if row is None:
        raise HTTPException(404, "没有这段会话")
    return row


@router.get("")
def conversations(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    rows = db.scalars(
        select(AiConversation)
        .where(AiConversation.resident_id == me.id)
        .order_by(AiConversation.updated_at.desc(), AiConversation.id.desc())
        .limit(rules.LIST_LIMIT)
    )
    return {"items": [conversation_out(row) for row in rows]}


class ConversationIn(BaseModel):
    title: str = Field(default=rules.DEFAULT_TITLE, max_length=rules.TITLE_MAX)


@router.post("", status_code=201)
def create_conversation(body: ConversationIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    title = body.title.strip() or rules.DEFAULT_TITLE
    row = AiConversation(resident_id=me.id, title=title)
    db.add(row)
    db.commit()
    return conversation_out(row)


@router.get("/{conversation_id}")
def get_conversation(conversation_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row = owned(db, me, conversation_id)
    return {"conversation": conversation_out(row), "messages": [message_out(m) for m in row.messages]}


@router.delete("/{conversation_id}", status_code=204)
def delete_conversation(conversation_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    row = owned(db, me, conversation_id)
    db.delete(row)
    db.commit()


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=rules.MESSAGE_MAX)
    mode: Literal["think", "fast"] = "think"


@router.post("/{conversation_id}/messages")
async def send_message(
    request: Request,
    response: Response,
    conversation_id: int,
    body: MessageIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "请输入要问的内容")
    conversation = owned(db, me, conversation_id)
    history = [
        {"role": message.role, "content": message.content}
        for message in conversation.messages[-rules.HISTORY_MESSAGES :]
    ]
    messages = [*history, {"role": "user", "content": text}]
    actions: list[dict] = []

    accept_lang = (request.headers.get("accept-language") or "").lower()
    lang = "en" if accept_lang.startswith("en") else "zh"

    def _run_tool(name: str, args: dict) -> str:
        return butler_tools.execute_tool(db, me, name, args, actions)

    with charge(request, response, me, "chat") as bill:
        try:
            reply = await _complete(messages, tool_runner=_run_tool, lang=lang)
        except service.UpstreamError as exc:
            db.add(
                AiCall(
                    capability="text",
                    model=ICTREK_MODEL,
                    caller="ai_conversation",
                    ok=False,
                    error=f"{type(exc).__name__}: {exc}"[:300],
                    elapsed_ms=0,
                )
            )
            db.commit()
            raise HTTPException(exc.status, str(exc)) from exc
        except (httpx.HTTPError, RuntimeError, ValueError, KeyError) as exc:
            db.add(
                AiCall(
                    capability="text",
                    model=ICTREK_MODEL,
                    caller="ai_conversation",
                    ok=False,
                    error=f"{type(exc).__name__}: {exc}"[:300],
                    elapsed_ms=0,
                )
            )
            db.commit()
            raise HTTPException(502, "AI 服务暂时不可用，请重试") from exc

        content = str(reply.get("content") or "").strip()
        if not content:
            raise HTTPException(502, "AI 没有返回内容，请重试")
        usage = reply.get("usage") or {}
        bill["counts"] = [int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0)]
        model = str(reply.get("model") or ICTREK_MODEL)
        db.add(
            AiCall(
                capability="text",
                model=model,
                caller="ai_conversation",
                ok=True,
                elapsed_ms=int(reply.get("elapsed_ms") or 0),
                input_tokens=int(usage.get("input_tokens") or 0),
                output_tokens=int(usage.get("output_tokens") or 0),
                cost_yuan=round(
                    pricing.text_cost(int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0)),
                    6,
                ),
            )
        )
        user_message = AiConversationMessage(conversation_id=conversation.id, role="user", content=text)
        assistant_message = AiConversationMessage(conversation_id=conversation.id, role="assistant", content=content)
        db.add_all([user_message, assistant_message])
        if conversation.title == rules.DEFAULT_TITLE:
            conversation.title = text[: rules.TITLE_MAX]
        conversation.updated_at = utcnow()
        db.commit()
        return {
            "conversation": conversation_out(conversation),
            "user": message_out(user_message),
            "assistant": message_out(assistant_message),
            "actions": actions,
        }


@router.post("/{conversation_id}/messages/stream")
async def send_message_stream(
    request: Request,
    response: Response,
    conversation_id: int,
    body: MessageIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """SSE 实时流式对话：推送真实 LLM 思考 token、工具调用进度与正文流。"""
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "请输入要问的内容")
    conversation = owned(db, me, conversation_id)
    history = [
        {"role": message.role, "content": message.content}
        for message in conversation.messages[-rules.HISTORY_MESSAGES :]
    ]
    messages = [*history, {"role": "user", "content": text}]
    accept_lang = (request.headers.get("accept-language") or "").lower()
    lang = "en" if accept_lang.startswith("en") else "zh"

    async def event_gen():
        actions: list[dict] = []

        def _run_tool(name: str, args: dict) -> str:
            return butler_tools.execute_tool(db, me, name, args, actions)

        def _sse(obj: dict) -> str:
            return f"data: {json.dumps(obj, ensure_ascii=False)}\n\n"

        with charge(request, response, me, "chat") as bill:
            final_res: dict | None = None
            try:
                async with httpx.AsyncClient(timeout=LLM_TIMEOUT) as http:
                    async for evt in service.complete_stream(
                        http, messages, tool_runner=_run_tool, lang=lang, mode=body.mode
                    ):
                        if evt.get("type") == "result":
                            final_res = evt
                        else:
                            yield _sse(evt)
            except service.UpstreamError as exc:
                db.add(
                    AiCall(
                        capability="text",
                        model=ICTREK_MODEL,
                        caller="ai_conversation",
                        ok=False,
                        error=f"{type(exc).__name__}: {exc}"[:300],
                        elapsed_ms=0,
                    )
                )
                db.commit()
                yield _sse({"type": "error", "message": str(exc)})
                return
            except (httpx.HTTPError, RuntimeError, ValueError, KeyError) as exc:
                db.add(
                    AiCall(
                        capability="text",
                        model=ICTREK_MODEL,
                        caller="ai_conversation",
                        ok=False,
                        error=f"{type(exc).__name__}: {exc}"[:300],
                        elapsed_ms=0,
                    )
                )
                db.commit()
                yield _sse({"type": "error", "message": "AI 服务暂时不可用，请重试"})
                return

            if not final_res or not str(final_res.get("content") or "").strip():
                yield _sse({"type": "error", "message": "AI 没有返回内容，请重试"})
                return

            content = str(final_res["content"]).strip()
            usage = final_res.get("usage") or {}
            bill["counts"] = [int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0)]
            model = str(final_res.get("model") or ICTREK_MODEL)
            db.add(
                AiCall(
                    capability="text",
                    model=model,
                    caller="ai_conversation",
                    ok=True,
                    elapsed_ms=int(final_res.get("elapsed_ms") or 0),
                    input_tokens=int(usage.get("input_tokens") or 0),
                    output_tokens=int(usage.get("output_tokens") or 0),
                    cost_yuan=round(
                        pricing.text_cost(int(usage.get("input_tokens") or 0), int(usage.get("output_tokens") or 0)),
                        6,
                    ),
                )
            )
            user_message = AiConversationMessage(conversation_id=conversation.id, role="user", content=text)
            assistant_message = AiConversationMessage(conversation_id=conversation.id, role="assistant", content=content)
            db.add_all([user_message, assistant_message])
            if conversation.title == rules.DEFAULT_TITLE:
                conversation.title = text[: rules.TITLE_MAX]
            conversation.updated_at = utcnow()
            db.commit()
            yield _sse(
                {
                    "type": "done",
                    "actions": actions,
                    "reasoning": final_res.get("reasoning") or "",
                    "elapsed_ms": final_res.get("elapsed_ms") or 0,
                }
            )

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
