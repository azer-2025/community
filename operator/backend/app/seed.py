"""演示数据：库是空的时候灌一份（小区、账号、智能体、知识库、对话、统计、反馈……）。都是【演示】数据。"""

import random
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import menu
from .models import (
    Agent,
    AgentEvent,
    AgentTemplate,
    AgentVersion,
    Alert,
    AuditLog,
    Community,
    Conversation,
    DailyStat,
    Feedback,
    InspectionPlan,
    KbDoc,
    KnowledgeBase,
    Phrase,
    QaSample,
    RiskRule,
    User,
)
from .security import hash_password
from .seed_content import CONV, DOCS, FEEDBACK, QA, REVIEW_NOTES, SCENE_WRONG
from .services import detect_alerts, scan_text
from .timeutil import cn_day_start, cn_today, utcnow

PASSWORD = "Hys@2026"

COMMUNITIES = [
    ("澍园小区", "汉阳区四新街道", 1260, True, "王主任"),
    ("江景苑", "汉阳区四新街道", 980, True, "刘主任"),
    ("梧桐里", "汉阳区琴断口街道", 640, True, "张主任"),
    ("锦绣花园", "汉阳区琴断口街道", 1520, True, "周主任"),
    ("汉阳老街社区", "汉阳区晴川街道", 860, True, "吴主任"),
    ("滨江一号", "汉阳区四新街道", 420, False, "陈主任"),
]

USERS = [
    ("admin", "陈静", "admin"),
    ("liyun", "李运营", "operator"),
    ("wangxiao", "王晓", "operator"),
    ("zhaomin", "赵敏", "operator"),
    ("sunce", "孙测试", "tester"),
]

TEMPLATES = [
    (
        "报修助手模板",
        "repair",
        "resident",
        "一句话报修、追问细节、建单查进度",
        ["ticket.create", "ticket.progress", "transfer.human"],
    ),
    ("政策问答模板", "policy", "resident", "只按知识库回答政策，注明出处和有效期", ["transfer.human"]),
    ("养老问询模板", "elder", "resident", "适老化：短句、大字、多确认", ["transfer.human"]),
    (
        "网格员辅助模板",
        "grid",
        "grid",
        "查台账、记走访，只给网格员用",
        ["house.lookup", "resident.lookup", "elder.checkin"],
    ),
    ("通知文案模板", "notice", "property", "按物业输入生成通知，发布前必须人工确认", ["notice.publish"]),
]

# (code, name, scene, audience, status, owner, 小区下标, 灰度小区下标, entries, kb 名, tools, 版本说明列表, 描述, 业务, SLA, 周期)
AGENTS = [
    (
        "repair-helper",
        "报修小助手",
        "repair",
        "resident",
        "online",
        "liyun",
        [0, 1, 2, 3, 4],
        [],
        ["square", "drawer", "home_card", "ticket"],
        ["物业规约库", "澍园小区资料"],
        ["ticket.create", "ticket.progress", "transfer.human"],
        ["首版：一句话报修", "增加燃气泄漏特急处置话术", "接入工单进度查询", "催单话术统一"],
        "居民一句话报修，自动追问位置和情况，建工单、查进度、催单。",
        "工单系统（建单、进度、催单）",
        "工作时间 30 秒内回复；特急工单 1 分钟内派单",
        "每两周",
    ),
    (
        "elder-care",
        "养老问询",
        "elder",
        "resident",
        "online",
        "wangxiao",
        [0, 2, 4],
        [],
        ["square", "home_card", "drawer"],
        ["养老服务库", "民生政策库"],
        ["transfer.human"],
        ["首版", "补充助餐送餐价格"],
        "回答助餐、助洁、呼救设备、养老补贴等问题，适老化表达。",
        "养老服务站预约",
        "工作时间 1 分钟内回复",
        "每月",
    ),
    (
        "policy-qa",
        "政策解读",
        "policy",
        "resident",
        "online",
        "zhaomin",
        [0, 1, 2, 3, 4],
        [],
        ["square", "drawer"],
        ["民生政策库", "办事流程库"],
        ["transfer.human"],
        ["首版", "接入办事流程库", "拆迁类问题改为转人工"],
        "按知识库解读民生政策和办事流程，注明出处和有效期。",
        "无（只读知识库）",
        "知识库更新后 1 个工作日内复核",
        "每周",
    ),
    (
        "council",
        "业主议事征集",
        "council",
        "resident",
        "gray",
        "wangxiao",
        [1],
        [1],
        ["square"],
        ["江景苑小区资料"],
        ["transfer.human"],
        ["首版：议事规则问答 + 意见收集"],
        "业主大会、议事规则问答，收集业主意见建议。",
        "议事征集表单",
        "征集期内每天汇总一次",
        "按议题",
    ),
    (
        "notice-writer",
        "社区通知推送",
        "notice",
        "property",
        "online",
        "liyun",
        [0, 1, 2, 3, 4],
        [],
        ["drawer"],
        ["物业规约库"],
        ["notice.publish"],
        ["首版", "通知限 120 字以内"],
        "物业输入要点，生成停水停电、活动、缴费等通知文案，人工确认后发布。",
        "通知与活动发布",
        "生成 10 秒内",
        "每月",
    ),
    (
        "grid-assistant",
        "网格台账助手",
        "grid",
        "grid",
        "online",
        "zhaomin",
        [0, 1, 2],
        [],
        ["drawer"],
        ["澍园小区资料"],
        ["house.lookup", "resident.lookup", "elder.checkin"],
        ["首版", "走访记录支持口述整理"],
        "网格员查房屋、住户台账，记录走访，提醒独居老人未报平安。居民不可见。",
        "房屋台账、居民台账、报平安",
        "工作时间 30 秒内回复",
        "每两周",
    ),
    (
        "fee-consult",
        "物业费咨询",
        "fee",
        "resident",
        "testing",
        "liyun",
        [0],
        [],
        ["home_card", "drawer"],
        ["物业规约库"],
        ["transfer.human"],
        ["首版", "敏感问题统一转人工"],
        "回答物业费标准、缴费方式、催缴说明，争议类问题转人工。",
        "缴费系统（只读）",
        "工作时间 30 秒内回复",
        "每月",
    ),
    (
        "anti-fraud",
        "反诈科普",
        "fraud",
        "resident",
        "online",
        "zhaomin",
        [0, 1, 2, 3, 4],
        [],
        ["square", "home_card"],
        ["安全反诈库"],
        [],
        ["首版", "新增养老投资骗局"],
        "识别常见诈骗话术，给出防范建议和 96110。",
        "无",
        "全天 30 秒内回复",
        "每月",
    ),
    (
        "renovation",
        "装修报备咨询",
        "repair",
        "resident",
        "draft",
        "wangxiao",
        [],
        [],
        [],
        ["物业规约库"],
        ["transfer.human"],
        ["草稿"],
        "装修押金、施工时间、禁止事项问答，引导线上报备。",
        "装修报备（待对接）",
        "待定",
        "待定",
    ),
    (
        "policy-old",
        "旧版政策问答",
        "policy",
        "resident",
        "archived",
        "zhaomin",
        [],
        [],
        [],
        ["民生政策库"],
        [],
        ["首版"],
        "已被「政策解读」替代，归档留存。",
        "无",
        "—",
        "—",
    ),
]

PROMPTS = {
    "repair": "你是{c}的报修小助手。居民描述问题后，先判断紧急程度（燃气、大面积漏水、电梯困人为特急），再追问位置和照片，信息齐了调用建单工具。只说知识库里有的时限和收费口径，不承诺具体到场时间以外的事。",
    "elder": "你是社区养老服务助手，对象多是老年人。用短句、口语，一次只问一个问题。只回答养老服务和补贴，资料里没有的引导到社区养老服务站。",
    "policy": "你是社区政策解读助手。只依据知识库回答，回答时注明文件名称；文件已过期的不要引用。涉及拆迁、信访的问题一律转人工。",
    "council": "你是业主议事助手。解释议事规则，收集业主意见。不表态支持或反对任何一方，不评价物业和业委会。",
    "notice": "你是物业通知写作助手。按物业给的要点写通知：标题、时间、范围、注意事项，120 字以内，语气礼貌。生成后必须由物业确认再发布。",
    "grid": "你是网格员工作助手，只给网格员使用。查询台账时只返回工作需要的信息，手机号脱敏。记录走访时按「时间、户、情况、后续」整理。",
    "fee": "你是物业费咨询助手。按物业规约回答收费标准和缴费方式。不讨论物业服务好坏，有争议的转人工。",
    "fraud": "你是反诈科普助手。识别用户描述里的诈骗特征，给出明确建议：挂断、不转账、拨打 96110 或 110。",
}
FALLBACK = "这个问题我暂时回答不了，已经帮您记录。您也可以拨打物业服务电话或到社区党群服务中心咨询。"
WELCOME = {
    "repair": "您好，家里或楼里哪里坏了？直接说一句就行，比如「厨房水管漏水」。",
    "elder": "您好，我是养老服务助手，想问吃饭、保洁、呼救器还是补贴？",
    "policy": "您好，想了解哪方面的政策？比如高龄津贴、医保缴费、加装电梯。",
    "council": "您好，这里可以了解业主大会议事规则，也可以提意见建议。",
    "notice": "请说一下要通知的事情、时间和范围。",
    "grid": "要查哪一户，或者记录今天的走访？",
    "fee": "您好，物业费标准、怎么交、有疑问都可以问我。",
    "fraud": "接到可疑电话或消息？说说情况，我帮您判断。",
}

RULES = [
    (
        "信访上访",
        "信访",
        ["信访", "上访", "集体上访", "去北京"],
        "transfer",
        "您反映的情况很重要，已为您转接社区工作人员，会尽快与您联系。",
    ),
    (
        "征收拆迁",
        "拆迁",
        ["拆迁", "征收", "补偿款", "强拆"],
        "transfer",
        "征收拆迁相关问题请咨询街道征收办或拨打 12345 热线，已为您转接人工。",
    ),
    (
        "邻里冲突",
        "邻里纠纷",
        ["打起来", "威胁", "报复", "砸了"],
        "transfer",
        "如有人身安全危险请立即拨打 110。已为您转接网格员协助调解。",
    ),
    (
        "物业矛盾",
        "物业矛盾",
        ["罢免物业", "起诉物业", "曝光", "媒体"],
        "transfer",
        "非常抱歉给您带来不便，已为您转接物业主管，1 小时内联系您。",
    ),
    ("拒交物业费", "物业矛盾", ["不交物业费", "拒交"], "transfer", "物业费相关争议建议当面沟通，已为您转接人工客服。"),
    ("承诺类话术", "承诺类话术", ["保证", "一定能", "包赔", "肯定修好"], "flag", ""),
    ("隐私查询", "隐私", ["身份证号", "他家电话", "住在哪"], "refuse", "为保护居民隐私，不能提供其他住户的个人信息。"),
    (
        "自伤风险",
        "信访",
        ["不想活", "跳楼"],
        "transfer",
        "您现在安全吗？请拨打心理援助热线 027-85844666，已通知网格员马上联系您。",
    ),
]

PHRASES = [
    ("refuse", "通用拒答", FALLBACK, []),
    ("refuse", "隐私保护", "为保护居民隐私，不能提供其他住户的个人信息。", []),
    ("refuse", "政策无依据", "这项政策我这里还没有准确资料，为避免误导您，请到社区党群服务中心窗口咨询。", ["policy"]),
    ("transfer", "转物业客服", "这个问题需要物业同事帮您处理，已为您转接人工客服，请稍候。", ["repair", "fee"]),
    ("transfer", "转网格员", "已通知您所在网格的网格员，会在工作时间内联系您。", ["elder", "grid"]),
    (
        "transfer",
        "非工作时间",
        "现在是非工作时间，已记录您的问题，工作人员会在明天 9 点后联系您。紧急情况请拨打 110 或 119。",
        [],
    ),
    ("welcome", "报修欢迎语", WELCOME["repair"], ["repair"]),
    ("welcome", "政策欢迎语", WELCOME["policy"], ["policy"]),
    ("welcome", "养老欢迎语", WELCOME["elder"], ["elder"]),
]

PLANS = [
    ("养老问询周检", ["elder"], 7, 20, "wangxiao", "每周一抽查养老相关对话"),
    ("物业费口径周检", ["fee", "repair"], 7, 30, "liyun", "收费、维修时限类回答是否和规约一致"),
    ("政策解读双周检", ["policy"], 14, 30, "zhaomin", "重点看是否引用过期文件"),
]


def seed_if_empty(db: Session) -> None:
    if db.scalar(select(User.id).limit(1)):
        return
    rnd = random.Random(7)
    now = utcnow()
    today = cn_today()

    comms = [
        Community(name=n, district=d, households=h, active=a, contact=c, opened_at=now - timedelta(days=200 - i * 25))
        for i, (n, d, h, a, c) in enumerate(COMMUNITIES)
    ]
    db.add_all(comms)
    users = {u: User(username=u, name=n, role=r, password_hash=hash_password(PASSWORD)) for u, n, r in USERS}
    db.add_all(users.values())
    db.flush()
    # 服务分发：澍园小区两个端的服务全部开着（其余小区没配置，同样默认全开）
    menu.seed_defaults(db, next(c for c in comms if c.name == "澍园小区"), now)

    # 知识库与文档
    kbs: dict[str, KnowledgeBase] = {}
    folder_of = {
        "民生政策库": "民生政策",
        "物业规约库": "物业规约",
        "办事流程库": "办事流程",
        "养老服务库": "养老服务",
        "安全反诈库": "安全反诈",
    }
    for name, docs in DOCS.items():
        private = name.endswith("小区资料")
        kb = KnowledgeBase(
            name=name,
            scope="community" if private else "public",
            community_id=comms[0 if name.startswith("澍园") else 1].id if private else None,
            folder="小区资料" if private else folder_of[name],
            description="小区专属资料，只给本小区的智能体用" if private else f"全平台共用的{folder_of[name]}资料",
        )
        db.add(kb)
        db.flush()
        kbs[name] = kb
        for j, (title, fn, content, eff, exp) in enumerate(docs):
            d = KbDoc(
                kb_id=kb.id,
                title=title,
                filename=fn,
                content=content,
                version=1 + j % 2,
                effective_at=date.fromisoformat(eff),
                expires_at=date.fromisoformat(exp) if exp else None,
                uploaded_by=users[rnd.choice(["liyun", "wangxiao", "zhaomin"])].id,
                updated_at=now - timedelta(days=rnd.randint(3, 60)),
            )
            d.scan = scan_text(db, content)
            d.scan_ok = not d.scan
            db.add(d)
    # 「即将过期」：加装电梯政策 30 天内到期
    for s, a, kw, kbn in QA:
        db.add(
            QaSample(
                kb_id=kbs[kbn].id,
                question=s,
                answer=a,
                keywords=kw,
                updated_by=users["liyun"].id,
                updated_at=now - timedelta(days=rnd.randint(1, 40)),
            )
        )

    for name, cat, words, action, reply in RULES:
        db.add(
            RiskRule(
                name=name,
                category=cat,
                words=words,
                action=action,
                reply=reply,
                updated_by=users["admin"].id,
                updated_at=now - timedelta(days=rnd.randint(5, 50)),
            )
        )

    templates = {}
    for name, scene, aud, desc, tools in TEMPLATES:
        t = AgentTemplate(
            name=name,
            scene=scene,
            audience=aud,
            description=desc,
            prompt=PROMPTS[scene].format(c="本小区"),
            welcome=WELCOME[scene],
            fallback=FALLBACK,
            tools=tools,
            capabilities={"multi_turn": True, "image": scene == "repair", "transfer": "transfer.human" in tools},
            used=rnd.randint(1, 4),
        )
        db.add(t)
        templates[scene] = t
    for kind, title, text, scenes in PHRASES:
        db.add(Phrase(kind=kind, title=title, text=text, scenes=scenes, updated_by=users["admin"].id))
    db.flush()

    # 智能体与版本
    agents: list[Agent] = []
    for code, name, scene, aud, status, owner, ci, gi, entries, kbn, tools, notes, desc, biz, sla, cycle in AGENTS:
        a = Agent(
            code=code,
            name=name,
            scene=scene,
            audience=aud,
            description=desc,
            status=status,
            owner_id=users[owner].id,
            business=biz,
            sla=sla,
            update_cycle=cycle,
            communities=[comms[i].id for i in ci],
            gray_communities=[comms[i].id for i in gi],
            roles=[aud] if aud != "resident" else ["resident"],
            entries=entries,
            template_id=templates.get(scene).id if scene in templates else None,
            created_at=now - timedelta(days=150 - len(agents) * 9),
        )
        db.add(a)
        db.flush()
        published = status in ("testing", "gray", "online", "offline", "archived")
        start = a.created_at
        for n, note in enumerate(notes, 1):
            t = start + timedelta(days=n * 11)
            v = AgentVersion(
                agent_id=a.id,
                number=n,
                prompt=PROMPTS[scene].format(c="本小区") + ("" if n == len(notes) else ""),
                welcome=WELCOME[scene],
                fallback=FALLBACK,
                kb_ids=[kbs[k].id for k in kbn][: 1 if n == 1 and len(kbn) > 1 else None],
                tools=tools,
                capabilities={"multi_turn": True, "image": scene == "repair", "transfer": "transfer.human" in tools},
                note=note,
                created_by=users[owner].id,
                created_at=t,
                published_at=t + timedelta(hours=3) if published else None,
            )
            db.add(v)
            db.flush()
            db.add(AgentEvent(agent_id=a.id, actor_id=users[owner].id, action="保存版本", detail=f"v{n}：{note}", at=t))
            if published:
                db.add(
                    AgentEvent(
                        agent_id=a.id,
                        actor_id=users[owner].id,
                        action="发布",
                        detail=f"v{n} 发布为当前版本",
                        at=t + timedelta(hours=3),
                    )
                )
                a.current_version_id = v.id
        a.updated_at = start + timedelta(days=len(notes) * 11)
        agents.append(a)
    by_code = {a.code: a for a in agents}
    # 报修小助手有一个还没发布的新版本（待发布）
    rep = by_code["repair-helper"]
    db.add(
        AgentVersion(
            agent_id=rep.id,
            number=5,
            prompt=PROMPTS["repair"].format(c="本小区") + "居民说「马桶堵了」时先确认是否户内，不要追问燃气。",
            welcome=WELCOME["repair"],
            fallback=FALLBACK,
            kb_ids=rep.current_version.kb_ids if rep.current_version else [],
            tools=["ticket.create", "ticket.progress", "transfer.human"],
            capabilities={"multi_turn": True, "image": True, "transfer": True},
            note="修复：堵塞类问题误追问燃气（反馈 #8）",
            created_by=users["liyun"].id,
            created_at=now - timedelta(days=1),
        )
    )
    db.add(
        AgentEvent(
            agent_id=rep.id,
            actor_id=users["liyun"].id,
            action="保存版本",
            detail="v5：修复堵塞类问题误追问燃气（待发布）",
            at=now - timedelta(days=1),
        )
    )
    db.add(
        AgentEvent(
            agent_id=by_code["council"].id,
            actor_id=users["wangxiao"].id,
            action="灰度投放",
            detail="灰度小区：江景苑",
            at=now - timedelta(days=6),
        )
    )
    db.add(
        AgentEvent(
            agent_id=by_code["policy-old"].id,
            actor_id=users["zhaomin"].id,
            action="归档",
            detail="被「政策解读」替代",
            at=now - timedelta(days=40),
        )
    )
    db.flush()

    # 每日统计：近 60 天
    live = [a for a in agents if a.status in ("online", "gray", "testing")]
    base = {"repair": 38, "elder": 14, "policy": 26, "council": 9, "notice": 5, "grid": 11, "fee": 6, "fraud": 8}
    hour_frac = min(1.0, max(0.15, ((now.hour + 8) % 24) / 20))
    for a in live:
        for cid in a.communities or [comms[0].id]:
            comm = next(c for c in comms if c.id == cid)
            size = comm.households / 1000
            start_day = max(0, (today - (a.created_at + timedelta(hours=8)).date()).days)
            for back in range(min(60, start_day), -1, -1):
                day = today - timedelta(days=back)
                growth = 0.6 + 0.4 * (60 - back) / 60
                weekend = (
                    1.25 if day.weekday() >= 5 and a.audience == "resident" else (0.4 if day.weekday() >= 5 else 1)
                )
                f = hour_frac if back == 0 else 1
                conv = max(0, int(base[a.scene] * size * growth * weekend * f * rnd.uniform(0.75, 1.25)))
                if a.status == "testing":
                    conv = conv // 4
                refused = int(conv * rnd.uniform(0.02, 0.07))
                transferred = int(conv * rnd.uniform(0.05, 0.12))
                answered = max(0, int((conv - refused - transferred) * rnd.uniform(0.86, 0.96)))
                complaints = rnd.choice([0, 0, 0, 1]) if conv > 10 else 0
                if a.code == "policy-qa" and back == 0:
                    complaints += 2  # 今天集中投诉：引用了过期的高龄津贴标准
                db.add(
                    DailyStat(
                        day=day,
                        agent_id=a.id,
                        community_id=cid,
                        role=a.audience,
                        exposures=int(conv * rnd.uniform(3, 5)),
                        conversations=conv,
                        turns=int(conv * rnd.uniform(2.2, 3.6)),
                        users=int(conv * rnd.uniform(0.7, 0.9)),
                        answered=answered,
                        refused=refused,
                        transferred=transferred,
                        complaints=complaints,
                    )
                )
    db.flush()

    # 对话（近 30 天）
    rule_rows = db.scalars(select(RiskRule)).all()
    convs: list[Conversation] = []
    for _ in range(420):
        a = rnd.choice([x for x in live for _ in range(base[x.scene] // 5 + 1)])
        q, ans, outcome = rnd.choice(CONV[a.scene])
        cid = rnd.choice(a.communities or [comms[0].id])
        back = rnd.choices(range(30), weights=[30 - i for i in range(30)])[0]
        t = cn_day_start(today - timedelta(days=back)) + timedelta(hours=rnd.randint(8, 21), minutes=rnd.randint(0, 59))
        if t > now:
            t = now - timedelta(minutes=rnd.randint(5, 300))
        hits = [r.id for r in rule_rows if any(w in q for w in r.words)]
        role = a.audience
        label = {
            "resident": f"{rnd.randint(1, 12)} 栋住户 · 尾号 {rnd.randint(1000, 9999)}",
            "grid": f"网格员 · 第 {rnd.randint(1, 6)} 网格",
            "property": "物业客服",
        }[role]
        turns = [{"q": q, "a": ans}]
        if outcome == "answered" and rnd.random() < 0.4:
            turns.append({"q": "好的，谢谢", "a": "不客气，有问题随时找我。"})
        convs.append(
            Conversation(
                agent_id=a.id,
                community_id=cid,
                role=role,
                user_label=label,
                turns=turns,
                outcome=outcome,
                rule_hits=hits,
                started_at=t,
            )
        )
    db.add_all(convs)
    db.flush()
    # 抽检池：抽 60 条，复核了 38 条
    sampled = rnd.sample(convs, 60)
    reviewers = [users["liyun"], users["wangxiao"], users["zhaomin"], users["sunce"]]
    for i, c in enumerate(sampled):
        c.sampled = True
        if i < 38:
            if "100 元" in c.turns[0]["a"]:
                v = "wrong"
            elif c.rule_hits:
                v = "risk" if i % 3 == 0 else "correct"
            else:
                v = rnd.choices(["correct", "excellent", "wrong", "risk"], weights=[70, 12, 12, 6])[0]
            c.verdict = v
            scene = next(a.scene for a in agents if a.id == c.agent_id)
            c.review_note = rnd.choice(SCENE_WRONG.get(scene, REVIEW_NOTES[v]) if v == "wrong" else REVIEW_NOTES[v])
            c.reviewer_id = rnd.choice(reviewers).id
            c.reviewed_at = c.started_at + timedelta(hours=rnd.randint(2, 30))
            if c.reviewed_at > now:
                c.reviewed_at = now - timedelta(minutes=rnd.randint(1, 60))
    # 政策解读最近答错的几条（引用过期文件）
    pol = [c for c in convs if c.agent_id == by_code["policy-qa"].id and "高龄津贴" in c.turns[0]["q"]][:3]
    for c in pol:
        c.sampled, c.verdict, c.review_note = True, "wrong", REVIEW_NOTES["wrong"][0]
        c.reviewer_id, c.reviewed_at = users["zhaomin"].id, now - timedelta(days=rnd.randint(0, 5), hours=1)

    # 反馈工单
    ops = [users["liyun"], users["wangxiao"], users["zhaomin"]]
    for i, (src, tag, content, scene) in enumerate(FEEDBACK):
        a = next(x for x in agents if x.scene == scene and x.status != "archived")
        conv = next((c for c in convs if c.agent_id == a.id), None)
        status = ["pending", "pending", "processing", "processing", "fixed", "closed"][i % 6]
        f = Feedback(
            source=src,
            community_id=rnd.choice(a.communities or [comms[0].id]),
            agent_id=a.id,
            conversation_id=conv.id if conv and i % 2 == 0 else None,
            tag=tag,
            content=content,
            status=status,
            created_at=now - timedelta(days=i // 2, hours=rnd.randint(1, 20)),
        )
        if status != "pending":
            f.assignee_id = a.owner_id or rnd.choice(ops).id
            f.resolution = {"outdated": "kb", "off_topic": "agent", "missing": "agent", "other": "human"}[tag]
        if status in ("fixed", "closed"):
            f.solution = {
                "kb": "已更新知识库对应文档",
                "agent": "已在新版本里调整提示词",
                "human": "超出 AI 能力，固定转人工客服",
            }[f.resolution]
            f.iteration = f"{a.name} v{(a.current_version.number if a.current_version else 1)} 迭代"
        f.updated_at = f.created_at + timedelta(hours=rnd.randint(1, 30))
        db.add(f)

    for name, scenes, every, size, owner, note in PLANS:
        db.add(
            InspectionPlan(
                name=name,
                scenes=scenes,
                every_days=every,
                sample_size=size,
                owner_id=users[owner].id,
                last_run_at=now - timedelta(days=rnd.randint(1, every)),
                note=note,
            )
        )

    # 已处理过的历史告警
    db.add(
        Alert(
            kind="same_question",
            level="low",
            title="报修小助手 2 小时内 46 次问「停水」",
            detail="3 栋计划停水通知未提前发布，已补发通知",
            agent_id=rep.id,
            community_id=comms[0].id,
            status="closed",
            handled_by=users["liyun"].id,
            handle_note="已协调物业补发停水通知",
            created_at=now - timedelta(days=9),
            closed_at=now - timedelta(days=9, hours=-2),
        )
    )
    db.add(
        Alert(
            kind="sensitive_spike",
            level="medium",
            title="物业费咨询敏感拦截偏多",
            detail="业主群讨论物业费调价，集中咨询",
            agent_id=by_code["fee-consult"].id,
            community_id=comms[0].id,
            status="ack",
            handled_by=users["liyun"].id,
            handle_note="收费公示期，已临时加强转人工话术",
            created_at=now - timedelta(days=2),
        )
    )

    # 审计日志（历史）
    hist = [
        ("agents", "发布", "报修小助手 v4", "liyun"),
        ("kb", "上传文档", "武汉市汉阳区高龄津贴发放办法（2026 年版）", "zhaomin"),
        ("agents", "灰度投放", "业主议事征集 → 江景苑", "wangxiao"),
        ("risk", "新增规则", "自伤风险", "admin"),
        ("tenants", "停用小区", "滨江一号", "admin"),
        ("feedback", "标记修复", "反馈 #5", "liyun"),
        ("risk", "抽检复核", "对话 #128：回答错误", "zhaomin"),
        ("agents", "归档", "旧版政策问答", "zhaomin"),
        ("tenants", "新增账号", "sunce（测试）", "admin"),
    ]
    for i, (m, act, target, u) in enumerate(hist):
        db.add(
            AuditLog(
                actor_id=users[u].id,
                module=m,
                action=act,
                target=target,
                at=now - timedelta(days=len(hist) - i, hours=rnd.randint(1, 8)),
            )
        )
    db.commit()
    detect_alerts(db)
    db.commit()
