"""演示数据：1 栋楼 100 户、5 位师傅、10 位老人，以及近两周的工单、告警、会话和调用日志。
只在 DEV_MODE 且库为空时灌入；数据随机但可复现（固定种子）。"""

import random
import uuid
from datetime import timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import rules
from .models import (
    AgentClient,
    Alert,
    AlertEvent,
    AuditLog,
    Building,
    Elder,
    FamilyContact,
    Handoff,
    HandoffMessage,
    House,
    McpService,
    Notice,
    Resident,
    Signup,
    Staff,
    TicketEvent,
    Worker,
)
from .security import hash_password, new_agent_token
from .services import assign_ticket, create_ticket
from .timeutil import cn_today, utcnow

DEMO_PASSWORD = "Hys@2026"
SURNAMES = "王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾萧田董袁潘蒋蔡余杜叶程魏苏吕丁任沈姚卢"
GIVEN = [
    "伟",
    "芳",
    "娜",
    "敏",
    "静",
    "磊",
    "洋",
    "勇",
    "艳",
    "杰",
    "娟",
    "涛",
    "明",
    "超",
    "秀英",
    "霞",
    "平",
    "刚",
    "桂英",
    "建华",
    "志强",
    "丽",
    "红梅",
    "海燕",
    "晓东",
    "文斌",
    "雪",
    "子涵",
    "浩然",
    "欣怡",
    "宇航",
    "思远",
    "佳琪",
    "梓萱",
    "国庆",
    "玉兰",
]
TICKET_SAMPLES = {
    "水电": ["卫生间灯不亮", "厨房插座没电", "空气开关老是跳闸", "热水器不出热水"],
    "管道漏水": ["厨房水槽下面漏水", "卫生间地漏返臭", "楼上渗水到我家天花板", "马桶堵了"],
    "门窗门锁": ["入户门锁芯坏了", "阳台推拉门卡住", "窗户关不严漏风"],
    "电梯": ["2 单元电梯异响", "1 单元电梯按钮失灵"],
    "燃气": ["厨房有燃气味"],
    "公共设施": ["楼道声控灯坏了", "单元门禁刷不开", "地下车库积水"],
    "其他": ["家里有老鼠", "快递柜打不开"],
}


# 演示用的完工照片占位图（web/admin/public/demo/）；正式照片由师傅端完工上传（W4）
DEMO_PHOTOS = ["/demo/photo-before.svg", "/demo/photo-after.svg", "/demo/photo-part.svg"]


def _name(rng: random.Random) -> str:
    return rng.choice(SURNAMES) + rng.choice(GIVEN)


def _phone(rng: random.Random) -> str:
    return "1" + rng.choice("35789") + "".join(rng.choice("0123456789") for _ in range(9))


def seed_if_empty(db: Session) -> None:
    if db.scalar(select(func.count()).select_from(Staff)):
        return
    rng = random.Random(20261109)
    pics = random.Random(1118)  # 照片单独一个随机数，不打乱其他演示数据
    now = utcnow()

    for username, name, role in [
        ("admin", "平台管理员", "admin"),
        ("guanjia", "周管家", "manager"),
        ("zhuguan", "陈主管", "supervisor"),
        ("zhiban", "刘值班", "duty"),
        ("kefu", "王客服", "cs"),
    ]:
        db.add(Staff(username=username, name=name, role=role, password_hash=hash_password(DEMO_PASSWORD)))

    building = Building(name="1栋")
    db.add(building)
    houses: list[House] = []
    residents: list[Resident] = []
    for unit in ("1", "2"):
        for floor in range(1, 26):
            for room in ("01", "02"):
                house = House(
                    building=building, unit=unit, room=f"{floor:02d}{room}", area=rng.choice([78.5, 89.2, 105.6, 126.3])
                )
                houses.append(house)
                for i in range(rng.choice([1, 1, 2, 2, 3])):
                    r = Resident(
                        name=_name(rng),
                        phone=_phone(rng),
                        relation="业主" if i == 0 else rng.choice(["家属", "家属", "租户"]),
                        activated=rng.random() < 0.22,
                    )
                    house.residents.append(r)
                    residents.append(r)
    db.add_all(houses)

    workers = [
        Worker(name="杨师傅", phone=_phone(rng), skills="水电,综合", area="1 单元", shift_days="12345"),
        Worker(name="黄师傅", phone=_phone(rng), skills="管道,水电", area="2 单元", shift_days="12346"),
        Worker(name="赵师傅", phone=_phone(rng), skills="门窗,综合", area="全楼", shift_days="23457"),
        Worker(name="吴师傅", phone=_phone(rng), skills="电梯", area="全楼", shift_days="1234567"),
        Worker(name="孙师傅", phone=_phone(rng), skills="燃气,管道,综合", area="全楼", shift_days="13567"),
    ]
    db.add_all(workers)
    db.flush()

    # 工单：近 14 天，越早的越可能已完成
    for _ in range(86):
        category = rng.choices(list(TICKET_SAMPLES), weights=[22, 24, 12, 6, 2, 18, 6])[0]
        urgency = "critical" if category == "燃气" else rng.choices(["normal", "urgent"], weights=[78, 22])[0]
        created = now - timedelta(days=rng.uniform(0, 14) ** 1.1 if rng.random() < 0.9 else rng.uniform(0, 0.3))
        house = rng.choice(houses)
        resident = rng.choice(house.residents)
        t = create_ticket(
            db,
            house_id=house.id,
            resident_id=resident.id,
            category=category,
            urgency=urgency,
            title=rng.choice(TICKET_SAMPLES[category]),
            description="居民通过公众号对话报修，已附现场照片。",
            source=rng.choices(["ai", "manual"], weights=[68, 32])[0],
            actor="物业客服智能体",
            at=created,
        )
        age_hours = (now - created).total_seconds() / 3600
        skill = rules.CATEGORIES[category]
        fit = [w for w in workers if skill in w.skills] or workers
        if age_hours > 0.4 or rng.random() < 0.5:
            assign_ticket(
                db,
                t,
                rng.choice(fit),
                "陈主管" if rng.random() < 0.3 else "派单规则",
                at=created + timedelta(minutes=rng.randint(2, 25)),
            )
            limit_h = rules.URGENCY_LIMIT[urgency].total_seconds() / 3600
            done_prob = min(0.97, age_hours / (limit_h * 1.4))
            if rng.random() < done_prob:
                finished = created + timedelta(hours=rng.uniform(0.3, limit_h * 1.25))
                if finished < now:
                    t.status, t.finished_at = "done", finished
                    t.events.append(
                        TicketEvent(
                            at=finished - timedelta(minutes=20),
                            actor=t.worker.name,
                            action="待验收",
                            note="已拍照完成",
                            photos=pics.sample(DEMO_PHOTOS, pics.choice([1, 2, 2, 3])),
                        )
                    )
                    t.events.append(TicketEvent(at=finished, actor=resident.name, action="已完成", note="居民确认"))
                    if rng.random() < 0.7:
                        t.rating = rng.choices([5, 4, 3, 2], weights=[62, 26, 8, 4])[0]
                        t.comment = rng.choice(["师傅很快", "处理得很好", "", "等得有点久", "态度不错"])
            elif age_hours > 0.6:
                t.status = rng.choice(["processing", "assigned", "accepting"])
                if t.status != "assigned":
                    t.events.append(
                        TicketEvent(
                            at=t.assigned_at + timedelta(minutes=12),
                            actor=t.worker.name,
                            action="处理中",
                            note="已接单",
                        )
                    )

    # 固定几张需要处理的单，让看板上有“待派单 / 超时 / 快到期”可看
    # 最后一列是改派：(先派的师傅, 改派原因)，处理记录里能看到改派原因（B1-18）
    pinned = [
        ("燃气", "critical", "厨房有燃气味", None, timedelta(minutes=8), "pending", None),
        (
            "管道漏水",
            "urgent",
            "楼上渗水到我家天花板",
            workers[1],
            timedelta(hours=2, minutes=40),
            "assigned",
            (workers[4], "孙师傅在处理燃气特急单，改派黄师傅"),
        ),
        ("门窗门锁", "normal", "入户门锁芯坏了", workers[2], timedelta(hours=27), "processing", None),
        (
            "水电",
            "urgent",
            "空气开关老是跳闸",
            workers[0],
            timedelta(minutes=95),
            "processing",
            (workers[1], "居民要求换师傅"),
        ),
        ("公共设施", "normal", "单元门禁刷不开", None, timedelta(minutes=30), "pending", None),
    ]
    for category, urgency, title, worker, ago, status, reassigned in pinned:
        house = rng.choice(houses)
        t = create_ticket(
            db,
            house_id=house.id,
            resident_id=house.residents[0].id,
            category=category,
            urgency=urgency,
            title=title,
            description="居民通过公众号对话报修。",
            source="ai",
            actor="物业客服智能体",
            at=now - ago,
        )
        if worker and reassigned:
            first, reason = reassigned
            assign_ticket(db, t, first, "派单规则", at=t.created_at + timedelta(minutes=3))
            assign_ticket(db, t, worker, "陈主管", reason, at=t.created_at + timedelta(minutes=20))
            t.status = status
        elif worker:
            assign_ticket(db, t, worker, "派单规则", at=t.created_at + timedelta(minutes=3))
            t.status = status

    # 通知与活动
    today9 = now.replace(hour=1, minute=0, second=0, microsecond=0)  # 北京时间 9:00
    db.add_all(
        [
            Notice(
                kind="notice",
                title="11 月 12 日 9:00–15:00 2 单元停水检修",
                body="二次供水泵房检修，请提前储水。如有特殊情况请联系物业。",
                published=True,
                created_at=now - timedelta(days=2),
            ),
            Notice(
                kind="notice",
                title="冬季消防安全提示",
                body="请勿在楼道堆放杂物、电动车不得进楼充电。",
                published=True,
                created_at=now - timedelta(days=5),
            ),
            Notice(
                kind="notice",
                title="物业费缴纳通知（2026 年度）",
                body="可在公众号「我的」-「缴费」在线缴纳。",
                published=False,
                created_at=now - timedelta(hours=6),
            ),
        ]
    )
    activities = [
        Notice(
            kind="activity",
            title="银发智能手机课堂",
            body="教老人用微信视频、健康码、呼救按钮。",
            place="1 栋架空层活动室",
            start_at=today9 + timedelta(days=3),
            end_at=today9 + timedelta(days=3, hours=2),
            capacity=30,
            published=True,
            created_at=now - timedelta(days=3),
        ),
        Notice(
            kind="activity",
            title="周末亲子手工：做灯笼",
            body="材料物业提供，每户限 1 大 1 小。",
            place="小区中心广场",
            start_at=today9 + timedelta(days=5, hours=5),
            end_at=today9 + timedelta(days=5, hours=7),
            capacity=20,
            published=True,
            created_at=now - timedelta(days=1),
        ),
        Notice(
            kind="activity",
            title="义诊：量血压测血糖",
            body="社区卫生服务中心医生到场。",
            place="物业服务中心门口",
            start_at=today9 + timedelta(days=8),
            capacity=0,
            published=False,
            created_at=now - timedelta(hours=3),
        ),
    ]
    db.add_all(activities)
    db.flush()
    for act, n in zip(activities, (21, 9, 0), strict=True):
        for r in rng.sample(residents, n):
            act.signups.append(Signup(resident=r, created_at=now - timedelta(hours=rng.uniform(1, 60))))

    # 老人与家属
    elder_houses = rng.sample(houses, 10)
    elders = []
    notes = ["高血压，长期服药", "糖尿病", "腿脚不便，使用助行器", "轻度听力下降", "心脏支架术后", ""]
    for i, house in enumerate(elder_houses):
        e = Elder(
            house=house,
            name=rng.choice(SURNAMES) + rng.choice(["秀兰", "桂芳", "德明", "国华", "淑珍", "建国", "玉梅", "长根"]),
            age=rng.randint(68, 91),
            phone=_phone(rng),
            lives_alone=i < 4,
            device_id=f"SOS-{1001 + i}",
            checkin_time=rng.choice(["08:30", "09:00", "09:30"]),
            last_checkin=cn_today() if rng.random() < 0.8 else cn_today() - timedelta(days=1),
            consent_at=now - timedelta(days=rng.randint(1, 10)) if i < 9 else None,
            health_consent=i < 7,
        )
        e.health_note = rng.choice(notes) if e.health_consent else ""
        e.contacts = [
            FamilyContact(name=_name(rng), phone=_phone(rng), relation=rel, priority=p + 1)
            for p, rel in enumerate(rng.sample(["儿子", "女儿", "儿媳", "女婿", "孙子"], 2))
        ]
        elders.append(e)
    db.add_all(elders)
    db.flush()

    # 历史告警（已处置）
    for _ in range(7):
        e = rng.choice(elders)
        at = now - timedelta(days=rng.uniform(0.5, 13))
        kind = rng.choice(["sos", "sos", "no_checkin"])
        a = Alert(
            elder=e,
            kind=kind,
            status="handled",
            created_at=at,
            handled_at=at + timedelta(seconds=rng.randint(40, 600)),
            handled_by="刘值班",
            outcome=rng.choice(["误触", "已联系家属处理", "上门查看无碍"]),
        )
        a.events.append(AlertEvent(at=at, text=f"{rules.ALERT_KIND[kind]}触发（设备 {e.device_id}）"))
        a.events.append(
            AlertEvent(
                at=at + timedelta(seconds=3), text=f"已电话 + 短信通知 {e.contacts[0].relation} {e.contacts[0].name}"
            )
        )
        a.events.append(AlertEvent(at=a.handled_at, text=f"刘值班 确认已处置：{a.outcome}"))
        db.add(a)
    # 一条进行中的“未报平安”
    lazy = elders[3]
    lazy.last_checkin = cn_today() - timedelta(days=1)
    a = Alert(elder=lazy, kind="no_checkin", status="escalated", created_at=now - timedelta(minutes=18))
    a.events.append(AlertEvent(at=a.created_at, text=f"今日 {lazy.checkin_time} 未报平安，已语音提醒老人"))
    a.events.append(
        AlertEvent(
            at=a.created_at + timedelta(minutes=10),
            text=f"老人未响应，已短信提醒 {lazy.contacts[0].relation} {lazy.contacts[0].name}",
        )
    )
    a.events.append(AlertEvent(at=a.created_at + timedelta(minutes=15), text="家属 5 分钟未确认，已升级值班"))
    db.add(a)

    # 转人工会话
    chats = [
        (
            "waiting",
            "物业费账单有疑问",
            [
                "我家这个月物业费怎么比上个月多了 80 块？",
                "物业费按面积 × 单价计算，本月含公摊电费。需要转人工核对明细吗？",
                "要",
            ],
        ),
        (
            "waiting",
            "投诉邻居噪音",
            ["楼上每天晚上十一点还在拖椅子", "理解您的困扰，噪音需要物业管家上门协调，我帮您转接。"],
        ),
        (
            "active",
            "装修申请",
            ["我想下个月装修厨房，要办什么手续？", "需要提交装修申请表和施工方资质，具体押金标准我帮您转人工确认。"],
        ),
    ]
    kefu = None
    for status, reason, lines in (
        chats + [("closed", "停车位咨询", ["地下车库还有月租车位吗？", "我帮您转人工查询。"])] * 1
    ):
        h = Handoff(
            resident=rng.choice(residents),
            reason=reason,
            status=status,
            created_at=now - timedelta(minutes=rng.randint(2, 40)),
        )
        for i, text in enumerate(lines):
            h.messages.append(
                HandoffMessage(
                    sender="resident" if i % 2 == 0 else "ai", text=text, at=h.created_at + timedelta(seconds=20 * i)
                )
            )
        h.messages.append(
            HandoffMessage(
                sender="system", text="智能体已转人工，等待物业客服接入", at=h.created_at + timedelta(seconds=70)
            )
        )
        if status in ("active", "closed"):
            kefu = kefu or db.scalar(select(Staff).where(Staff.username == "kefu"))
            h.staff = kefu
            h.messages.append(
                HandoffMessage(
                    sender="system", text=f"物业客服 {kefu.name} 已接入", at=h.created_at + timedelta(seconds=90)
                )
            )
            h.messages.append(
                HandoffMessage(
                    sender="staff",
                    text="您好，我是物业客服小王，我来帮您处理。",
                    at=h.created_at + timedelta(seconds=100),
                )
            )
        if status == "closed":
            h.closed_at = h.created_at + timedelta(minutes=6)
        db.add(h)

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
    db.commit()
