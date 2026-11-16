"""模型转 JSON。"""

from . import rules
from .models import Agent, AgentVersion, Alert, Community, Conversation, Feedback, KbDoc, User
from .services import doc_status
from .timeutil import iso


def user_brief(u: User | None) -> dict | None:
    return {"id": u.id, "name": u.name} if u else None


def user_out(u: User) -> dict:
    return {
        "id": u.id,
        "username": u.username,
        "name": u.name,
        "role": u.role,
        "role_name": rules.ROLES[u.role],
        "active": u.active,
        "modules": rules.ROLE_MODULES[u.role],
        "can_write": u.role in rules.WRITE_ROLES,
        "created_at": iso(u.created_at),
        "last_login_at": iso(u.last_login_at),
    }


def community_out(c: Community) -> dict:
    return {
        "id": c.id,
        "name": c.name,
        "district": c.district,
        "households": c.households,
        "active": c.active,
        "ai_enabled": c.ai_enabled,
        "contact": c.contact,
        "opened_at": iso(c.opened_at),
    }


def version_out(v: AgentVersion, current_id: int | None = None) -> dict:
    return {
        "id": v.id,
        "number": v.number,
        "prompt": v.prompt,
        "welcome": v.welcome,
        "fallback": v.fallback,
        "kb_ids": v.kb_ids,
        "tools": v.tools,
        "capabilities": v.capabilities,
        "note": v.note,
        "author": user_brief(v.author),
        "created_at": iso(v.created_at),
        "published_at": iso(v.published_at),
        "current": v.id == current_id,
    }


def agent_row(a: Agent, stats: dict | None = None) -> dict:
    v = a.current_version
    return {
        "id": a.id,
        "code": a.code,
        "name": a.name,
        "scene": a.scene,
        "scene_name": rules.SCENES[a.scene],
        "audience": a.audience,
        "audience_name": rules.AUDIENCES[a.audience],
        "description": a.description,
        "status": a.status,
        "status_name": rules.AGENT_STATUS[a.status],
        "enabled": a.enabled,
        "owner": user_brief(a.owner),
        "business": a.business,
        "sla": a.sla,
        "update_cycle": a.update_cycle,
        "communities": a.communities,
        "gray_communities": a.gray_communities,
        "roles": a.roles,
        "entries": a.entries,
        "version": v.number if v else None,
        "kb_ids": v.kb_ids if v else [],
        "tools": v.tools if v else [],
        "updated_at": iso(a.updated_at),
        "created_at": iso(a.created_at),
        **(stats or {"calls": 0, "complaints": 0}),
    }


def doc_out(d: KbDoc, with_content: bool = False) -> dict:
    out = {
        "id": d.id,
        "kb_id": d.kb_id,
        "kb_name": d.kb.name,
        "title": d.title,
        "filename": d.filename,
        "version": d.version,
        "effective_at": d.effective_at.isoformat() if d.effective_at else None,
        "expires_at": d.expires_at.isoformat() if d.expires_at else None,
        "status": doc_status(d),
        "status_name": rules.DOC_STATUS[doc_status(d)],
        "scan": d.scan,
        "scan_ok": d.scan_ok,
        "uploader": user_brief(d.uploader),
        "updated_at": iso(d.updated_at),
        "chars": len(d.content),
    }
    if with_content:
        out["content"] = d.content
    return out


def conversation_out(c: Conversation) -> dict:
    return {
        "id": c.id,
        "agent": {"id": c.agent.id, "name": c.agent.name, "scene_name": rules.SCENES[c.agent.scene]},
        "community": {"id": c.community.id, "name": c.community.name},
        "role": c.role,
        "role_name": rules.AUDIENCES[c.role],
        "user_label": c.user_label,
        "turns": c.turns,
        "outcome": c.outcome,
        "outcome_name": rules.OUTCOMES[c.outcome],
        "rule_hits": c.rule_hits,
        "started_at": iso(c.started_at),
        "sampled": c.sampled,
        "verdict": c.verdict,
        "verdict_name": rules.VERDICTS.get(c.verdict or "", None),
        "review_note": c.review_note,
        "reviewer": user_brief(c.reviewer),
        "reviewed_at": iso(c.reviewed_at),
    }


def alert_out(a: Alert) -> dict:
    return {
        "id": a.id,
        "kind": a.kind,
        "kind_name": rules.ALERT_KINDS[a.kind],
        "level": a.level,
        "level_name": rules.ALERT_LEVELS[a.level],
        "title": a.title,
        "detail": a.detail,
        "agent": {"id": a.agent.id, "name": a.agent.name, "enabled": a.agent.enabled, "status": a.agent.status}
        if a.agent
        else None,
        "community": {"id": a.community.id, "name": a.community.name} if a.community else None,
        "status": a.status,
        "status_name": rules.ALERT_STATUS[a.status],
        "handle_note": a.handle_note,
        "created_at": iso(a.created_at),
        "closed_at": iso(a.closed_at),
    }


def feedback_out(f: Feedback, with_conversation: bool = False) -> dict:
    out = {
        "id": f.id,
        "source": f.source,
        "source_name": rules.FEEDBACK_SOURCES[f.source],
        # 居民在居民端、商户在商户端提的（从中台拉来的，D-115、D-225），不是演示数据
        "from_hub": f.hub_id is not None or f.source == "merchant",
        "community": {"id": f.community.id, "name": f.community.name} if f.community else None,
        "agent": {"id": f.agent.id, "name": f.agent.name} if f.agent else None,
        "conversation_id": f.conversation_id,
        "tag": f.tag,
        "tag_name": rules.FEEDBACK_TAGS[f.tag],
        "content": f.content,
        "status": f.status,
        "status_name": rules.FEEDBACK_STATUS[f.status],
        "assignee": user_brief(f.assignee),
        "resolution": f.resolution,
        "resolution_name": rules.RESOLUTIONS.get(f.resolution or "", None),
        "solution": f.solution,
        "iteration": f.iteration,
        "created_at": iso(f.created_at),
        "updated_at": iso(f.updated_at),
    }
    if with_conversation:
        out["conversation"] = conversation_out(f.conversation) if f.conversation else None
    return out
