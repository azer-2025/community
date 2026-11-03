"""MCP 注册表、智能体令牌与近 7 天调用日志（审计与计量，A）。"""

import random
import uuid
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..models.audit import AgentClient, AuditLog, McpService
from ..models.houses import Resident
from ..security import new_agent_token

REQUIRES = ("houses",)


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    # MCP 注册表与智能体
    services = [
        ("hys-identity", "get_current_user,get_household,list_members,check_consent", "成员 A"),
        ("hys-ticket", "create_ticket,get_ticket,list_my_tickets,rate_ticket,escalate", "成员 A / B"),
        ("hys-dispatch", "recommend_assignee,assign,reassign", "成员 A"),
        ("hys-notify", "send_sms,send_template,get_delivery_status", "成员 A"),
        ("hys-eldercare", "get_alert_status,acknowledge_alert,checkin", "成员 A"),
        ("hys-handoff", "handoff_to_human,get_queue_status", "成员 B"),
        ("hys-knowledge", "search_faq,get_notice,list_activities,signup_activity", "成员 B"),
    ]
    for name, tools, owner in services:
        db.add(McpService(name=name, url=f"http://mcp-{name.removeprefix('hys-')}:9000/mcp", tools=tools, owner=owner))
    for name, scopes in [
        ("物业客服智能体", "hys-identity,hys-ticket,hys-knowledge,hys-handoff"),
        ("家庭管家智能体", "hys-identity,hys-ticket,hys-knowledge,hys-handoff,hys-eldercare"),
        ("规则引擎", "hys-notify,hys-ticket,hys-eldercare,hys-dispatch"),
    ]:
        _, prefix, digest = new_agent_token()
        db.add(AgentClient(name=name, token_prefix=prefix, token_hash=digest, scopes=scopes))

    # 调用日志
    risk = {"get": "read", "list": "read", "search": "read", "check": "read", "recommend": "read"}
    agent_tools = {
        "物业客服智能体": [
            ("hys-identity", "get_current_user"),
            ("hys-knowledge", "search_faq"),
            ("hys-ticket", "create_ticket"),
            ("hys-ticket", "list_my_tickets"),
            ("hys-ticket", "get_ticket"),
            ("hys-handoff", "handoff_to_human"),
        ],
        "家庭管家智能体": [
            ("hys-identity", "get_household"),
            ("hys-knowledge", "list_activities"),
            ("hys-knowledge", "signup_activity"),
            ("hys-knowledge", "get_notice"),
            ("hys-eldercare", "checkin"),
        ],
        "规则引擎": [
            ("hys-notify", "send_sms"),
            ("hys-notify", "send_template"),
            ("hys-dispatch", "assign"),
            ("hys-eldercare", "get_alert_status"),
        ],
    }
    logs = []
    for _ in range(1600):
        agent = rng.choices(list(agent_tools), weights=[60, 28, 12])[0]
        service, tool = rng.choice(agent_tools[agent])
        ok = rng.random() > 0.025
        logs.append(
            AuditLog(
                at=now - timedelta(days=rng.uniform(0, 7) ** 1.05),
                trace_id=uuid.UUID(int=rng.getrandbits(128)).hex[:16],
                agent=agent,
                resident=rng.choice(residents) if agent != "规则引擎" else None,
                service=service,
                tool=tool,
                risk=risk.get(tool.split("_")[0], "write"),
                duration_ms=int(rng.lognormvariate(4.6, 0.6)),
                ok=ok,
                error="" if ok else rng.choice(["upstream timeout", "consent required", "rate limited"]),
            )
        )
    db.add_all(logs)
