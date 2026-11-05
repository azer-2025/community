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

KEY = "idempotency_key:string:幂等键，网络重试时用同一个"


def spec(name: str, title: str, description: str, risk: str, *params: str) -> dict:
    """「参数名:类型:说明」，参数名带 ? 表示可选。"""
    out = []
    for p in params:
        pname, ptype, pdesc = p.split(":", 2)
        out.append(
            {"name": pname.rstrip("?"), "type": ptype, "required": not pname.endswith("?"), "description": pdesc}
        )
    return {"name": name, "title": title, "description": description, "risk": risk, "params": out}


BUILTIN = [
    (
        "hys-identity",
        "身份与授权",
        "身份",
        "当前居民是谁、住哪套房、同户成员，以及是否签了授权。只返回本人和当前房屋的信息。",
        "成员 A",
        [
            ("get_current_resident", "当前居民", "姓名、手机号后四位、与当前房屋的关系", "read"),
            ("get_household", "住户信息", "当前房屋（楼栋/单元/房号）、同户成员、名下房屋数", "read"),
            ("check_consent", "查授权", "是否已同意", "read", "scope:basic / health:授权范围"),
        ],
    ),
    (
        "hys-ticket",
        "报修工单",
        "报修",
        "居民一句话报修建单，查进度、催单、取消和评价。",
        "成员 A / B",
        [
            (
                "create_ticket",
                "建报修单",
                "建报修单，返回工单号和处理时限",
                "write",
                "category:string:报修分类",
                "urgency:string:紧急度",
                "title:string:一句话标题",
                "description:string:问题描述，公共区域写清地点",
                "photos?:string[]:照片地址",
                KEY,
            ),
            (
                "get_ticket",
                "查工单",
                "工单详情：状态、处理时限、师傅称呼、处理记录、能做的操作",
                "read",
                "ticket_no:string:工单号",
            ),
            (
                "list_my_tickets",
                "我的工单",
                "本户工单：工单号、标题、状态、处理时限、是否已评价",
                "read",
                "status?:string:按状态筛选",
            ),
            (
                "cancel_ticket",
                "取消工单",
                "取消工单",
                "write",
                "ticket_no:string:工单号",
                "reason:string:取消原因",
                KEY,
            ),
            (
                "escalate",
                "催单",
                "催单，返回是否已催和下次可催时间",
                "write",
                "ticket_no:string:工单号",
                "reason:string:催单原因",
                KEY,
            ),
            (
                "rate_ticket",
                "评价工单",
                "完工评价",
                "write",
                "ticket_no:string:工单号",
                "stars:integer:1–5 星",
                "tags?:string[]:评价标签",
                "comment?:string:文字评价",
                KEY,
            ),
        ],
    ),
    (
        "hys-notify",
        "消息通知",
        "通知",
        "给居民本人发通知，渠道由后端选（公众号模板消息或短信），限频。",
        "成员 A",
        [
            (
                "send_notice_to_resident",
                "发通知",
                "给居民本人发一条通知，模板只能用开放给智能体的",
                "trade",
                "template:string:模板编号",
                "params:object:模板参数",
                KEY,
            ),
            ("get_delivery_status", "查送达", "送达状态", "read", "message_id:string:发送时返回的编号"),
        ],
    ),
    (
        "hys-eldercare",
        "银发守护",
        "养老",
        "老人呼救告警的状态与确认、每日报平安。",
        "成员 A",
        [
            ("get_alert_status", "查告警", "告警状态与处理记录", "read", "alert_id?:string:告警编号，不填取最近一条"),
            ("acknowledge_alert", "确认告警", "家属确认已收到告警", "write", "alert_id:string:告警编号", KEY),
            ("checkin", "报平安", "今日报平安", "write", KEY),
        ],
    ),
    (
        "hys-handoff",
        "人工转接",
        "客服",
        "智能体答不了时转人工坐席，下班时间排队。",
        "成员 B",
        [
            ("handoff_to_human", "转人工", "转人工，返回排队位置", "write", "reason:string:转人工原因", KEY),
            ("get_queue_status", "查排队", "排队位置、预计等待", "read"),
        ],
    ),
    (
        "hys-knowledge",
        "知识与社区信息",
        "知识",
        "物业常见问题、社区通知和活动报名。",
        "成员 B",
        [
            ("search_faq", "查常见问题", "问答片段和出处", "read", "query:string:居民的问题"),
            (
                "get_notice",
                "查社区通知",
                "已发布的社区通知",
                "read",
                "notice_id?:string:通知编号",
                "days?:integer:最近几天",
            ),
            (
                "list_activities",
                "社区活动",
                "已发布活动和剩余名额",
                "read",
                "from?:string:开始日期",
                "to?:string:结束日期",
            ),
            ("signup_activity", "活动报名", "活动报名", "write", "activity_id:string:活动编号", KEY),
        ],
    ),
]

AMAP = [
    ("maps_geo", "地址转坐标", "把地址转成经纬度", "read", "address:string:结构化地址", "city?:string:城市"),
    ("maps_regeocode", "坐标转地址", "把经纬度转成地址", "read", "location:string:经纬度"),
    (
        "maps_around_search",
        "周边搜索",
        "周边搜索",
        "read",
        "location:string:中心点经纬度",
        "keywords?:string:关键词",
        "radius?:string:半径（米）",
    ),
    ("maps_text_search", "搜地点", "关键词搜索地点", "read", "keywords:string:关键词", "city?:string:城市"),
    (
        "maps_direction_walking",
        "步行路线",
        "步行路线规划",
        "read",
        "origin:string:起点经纬度",
        "destination:string:终点经纬度",
    ),
    (
        "maps_direction_driving",
        "驾车路线",
        "驾车路线规划",
        "read",
        "origin:string:起点经纬度",
        "destination:string:终点经纬度",
    ),
    ("maps_weather", "查天气", "查询城市天气", "read", "city:string:城市名或 adcode"),
]


def seed(db: Session, rng: random.Random, now: datetime) -> None:
    residents = db.scalars(select(Resident).order_by(Resident.id)).all()
    # MCP 注册表：工具明细照 docs/mcp-tools/*.md（真服务上线后由「刷新工具」从服务读）
    for name, title, category, summary, owner, tools in BUILTIN:
        db.add(
            McpService(
                name=name,
                title=title,
                summary=summary,
                category=category,
                url=f"http://mcp-{name.removeprefix('hys-')}:9000/mcp",
                tool_specs=[spec(*t) for t in tools],
                synced_at=now - timedelta(hours=rng.randint(2, 30)),
                owner=owner,
            )
        )
    # 样例服务 hello（mcp/hello/）：本地联调网关、智能体运行时用，地址就是本机默认端口（A2-15）
    db.add(
        McpService(
            name="hello",
            title="样例服务",
            summary="联调用的样例服务：原样返回、当前时间、查看网关注入的调用身份。",
            category="其他",
            url="http://127.0.0.1:8201/mcp",
            tool_specs=[
                spec("echo", "原样返回", "原样返回传入的文字。", "read", "text:string:"),
                spec("now", "当前时间", "返回当前北京时间（ISO 8601，带时区）。", "read"),
                spec("whoami", "调用身份", "返回网关注入的调用身份：智能体、调用链编号、居民、房屋。", "read"),
            ],
            synced_at=now - timedelta(hours=1),
            owner="成员 A",
        )
    )
    db.add(
        McpService(
            name="amap",
            title="高德地图",
            summary="高德官方 MCP：地理编码、周边搜索、路线规划、天气查询。演示数据，没有真连过。",
            category="地图",
            kind="external",
            url="https://mcp.amap.com/mcp?key=${AMAP_MCP_KEY}",
            tool_specs=[spec(*t) for t in AMAP],
            synced_at=now - timedelta(days=1),
            owner="第三方",
            enabled=False,
        )
    )
    for name, scopes in [
        ("物业客服智能体", "hys-identity,hys-ticket,hys-knowledge,hys-handoff"),
        ("家庭管家智能体", "hys-identity,hys-ticket,hys-knowledge,hys-handoff,hys-eldercare"),
    ]:
        _, prefix, digest = new_agent_token()
        db.add(AgentClient(name=name, token_prefix=prefix, token_hash=digest, scopes=scopes))

    # 调用日志
    risk = {"get": "read", "list": "read", "search": "read", "check": "read"}
    agent_tools = {
        "物业客服智能体": [
            ("hys-identity", "get_current_resident"),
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
            ("hys-eldercare", "get_alert_status"),
        ],
    }
    logs = []
    for _ in range(1600):
        agent = rng.choices(list(agent_tools), weights=[66, 34])[0]
        service, tool = rng.choice(agent_tools[agent])
        ok = rng.random() > 0.025
        logs.append(
            AuditLog(
                at=now - timedelta(days=rng.uniform(0, 7) ** 1.05),
                trace_id=uuid.UUID(int=rng.getrandbits(128)).hex[:16],
                agent=agent,
                resident=rng.choice(residents),
                service=service,
                tool=tool,
                risk=risk.get(tool.split("_")[0], "write"),
                duration_ms=int(rng.lognormvariate(4.6, 0.6)),
                ok=ok,
                error="" if ok else rng.choice(["upstream timeout", "consent required", "rate limited"]),
            )
        )
    db.add_all(logs)
