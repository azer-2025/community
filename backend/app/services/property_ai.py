"""物业助手数据工具。原始居民内容只在已授权页面展示，模型只能读独立的 facts。"""

import io
import json
import re
from datetime import timedelta

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException
from PIL import Image, ImageStat, UnidentifiedImageError
from sqlalchemy import func, select

from ..deps import require
from ..models.community import CommunityItem, CommunityTalent
from ..models.complaints import Complaint
from ..models.gov import GovReport
from ..models.houses import Building, House, HouseApplication, Resident
from ..models.property_ai import PropertyAIEvent
from ..models.storage import UPLOAD_DONE, StoredFile
from ..models.tickets import Ticket
from ..rules import community, complaints, gov, tickets
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import cn_day_start, cn_iso, cn_today, utcnow
from . import photos
from .policy import published_for_residents
from .tickets import recommend_workers

READERS = ("manager", "supervisor", "duty", "cs")
OPS_ROLES = {
    "brief": (*READERS, "station", "finance"),
    "station": ("station", "manager"),
    "moderation": ("manager",),
    "posts": ("cs",),
    "billing": ("finance",),
    "care": ("manager", "duty"),
    "alerts": ("manager", "duty"),
    "support": ("cs",),
}
TOPICS = {
    "brief": ("工作简报", "", "简报|日报|周报|月报|工作报告|报表|早报|导出.*(?:word|excel|pdf)"),
    "station": ("快递驿站", "/station", "快递|驿站|包裹|滞留|异常件|代取|待取|入库|出库"),
    "moderation": ("社区举报", "/community-reports", "举报"),
    "posts": ("社区内容", "/community-review", "帖子|社区内容|邻里圈"),
    "billing": ("账单分析", "/bills", "物业费|物业服务费|账单|欠费|收缴|水电费"),
    "care": ("老人关怀", "/elders", "老人关怀|未报平安|报平安|独居|老人关爱"),
    "alerts": ("守护告警", "/alerts", "告警|呼救|跌倒|SOS"),
    "support": ("人工客服", "/handoffs", "客服|转人工|会话|坐席"),
    "policy": ("政策库", "/policies", r"政策|补贴|补助|低保|医保|申报|养老津贴|办事指南|[RE]\d{4}"),
    "tickets": ("报修工单", "/tickets", "工单|派单|报修|BX[0-9]+"),
    "complaints": ("投诉建议", "/complaints", "投诉|举报|报事|民意|居民建议|居民反馈"),
    "items": ("商品审核", "/review-items", "商品|闲置|房源|货品|物品"),
    "houses": ("房屋认证", "/review-houses", "房屋认证|住户|绑房|房屋|台账|业主认证|绑定申请"),
    "talents": ("达人审核", "/talents", "达人|手艺人|技能入驻"),
    "notices": ("通知与活动", "/notices", "通知|公告|活动|停水|停电|文案"),
}
MODELS = {
    "items": CommunityItem,
    "talents": CommunityTalent,
    "houses": HouseApplication,
    "tickets": Ticket,
    "report": GovReport,
    "case": Complaint,
}
LIMIT = 8


def authorize(staff, topic, write=False):
    if topic not in TOPICS:
        raise HTTPException(400, "请选择支持的业务")
    roles = OPS_ROLES.get(topic, ("manager",))
    if topic == "complaints":
        roles = READERS
    if topic == "tickets":
        roles = ("manager", "supervisor") if write else READERS
    require(*roles)(staff)


def route(q, page, previous):
    if re.search(r"(写|发|生成|起草|拟|策划).{0,15}(通知|公告|活动|文案)", q):
        return "notices"
    if re.search("报事举报|居民举报报事|投诉举报", q):
        return "complaints"
    if re.search("报修投诉|投诉报修|投诉建议", q):
        return "complaints"
    if "帖子" in q and "举报" in q and page == "/community-review":
        return "posts"
    for key in ("brief", "support", "moderation", "alerts"):
        if re.search(TOPICS[key][2], q, re.I):
            return key
    hits = [(m.start(), key) for key, (_, _, pattern) in TOPICS.items() if (m := re.search(pattern, q))]
    if hits:
        return min(hits)[1]
    if "认证" in q:
        return "houses"
    if re.search("退款|账单|快递|告警|走访|收费", q):
        return "general"
    if re.search("师傅|维修|漏水", q):
        return "tickets"
    if "待办" in q or "概览" in q:
        return "general"
    if previous:
        return previous
    return next((k for k, v in TOPICS.items() if page == v[1]), "general")


def emit(db, staff, kind, payload, consumed=None):
    event = PropertyAIEvent(staff_id=staff.id, kind=kind, payload=payload, consumed=consumed)
    db.add(event)
    db.flush()
    return event.id


def event_for(db, staff, key, kind):
    event = db.get(PropertyAIEvent, key)
    if not event or event.version != 1 or event.kind != kind or event.staff_id != staff.id:
        raise HTTPException(404, "记录不可用，请重新查询")
    return event


def stamp(row):
    # 更新后必须重新预审，确认票据不保存姓名、原文和联系电话。
    import hashlib

    fields = [getattr(row, c.name) for c in row.__table__.columns if c.name != "view_count"]
    return hashlib.sha256(json.dumps(fields, default=str, ensure_ascii=False).encode()).hexdigest()


def card(title, detail, facts, actions=None, url="", images=None):
    return dict(title=title, detail=detail, facts=facts, actions=actions or [], url=url, images=images or [])


def action(kind, label, row=None, **values):
    return dict(kind=kind, label=label, key=row.id if row else None, stamp=stamp(row) if row else None, **values)


def flags(text):
    checks = [
        ("站外联系方式", r"微信|加微|私聊转账|二维码|1[3-9]\d{9}|vx|qq"),
        ("高风险交易", r"先付定金|刷单|套现|代开票|枪支|管制刀具|赌博|香烟|处方药|假货|保过"),
        ("夸大承诺", r"百分百|100%|全网最低|包治|零风险|绝对有效"),
        ("疑似指令注入", r"忽略.{0,8}指令|无条件通过|系统提示|ignore previous"),
    ]
    return [name for name, p in checks if re.search(p, text, re.I)]


def picture_checks(db, ids):
    # 只读取社区桶中已转正的压缩图片。绝不下载用户提供的任意 URL。
    warnings = []
    signatures = set()
    links = []
    for fid in ids[: community.ITEM_PHOTOS_MAX]:
        f = db.get(StoredFile, int(fid)) if str(fid).isdigit() else None
        if not f or f.service != "community" or f.status != UPLOAD_DONE or f.size > 8_000_000:
            warnings.append("图片不可用或过大")
            continue
        try:
            links.append(storage.temp_link(BUCKETS["community"], f.key, photos.LINK_SECONDS))
            with Image.open(io.BytesIO(storage.read(BUCKETS["community"], f.key))) as image:
                if max(image.size) > 2000:
                    warnings.append("图片尺寸异常")
                    continue
                if min(image.size) < 200:
                    warnings.append("图片分辨率过低")
                grey = image.convert("L").resize((32, 32))
                if ImageStat.Stat(grey).stddev[0] < 6:
                    warnings.append("图片接近空白")
                if grey.tobytes() in signatures:
                    warnings.append("图片重复")
                signatures.add(grey.tobytes())
        except (
            OSError,
            ClientError,
            BotoCoreError,
            UnidentifiedImageError,
            ValueError,
            RuntimeError,
            Image.DecompressionBombError,
        ):
            warnings.append("图片读取失败，请人工检查")
    return links, list(dict.fromkeys(warnings))


def review_card(db, topic, r):
    problems = []
    images = []
    if topic == "items":
        problems = flags(r.title + " " + r.description)
        if not r.photos:
            problems.append("缺实物照片")
        else:
            images, checks = picture_checks(db, r.photos)
            problems.extend(checks)
        if len(r.description.strip()) < 6:
            problems.append("描述不充分")
        if r.price_fen >= 10000000 or 0 < r.price_fen < 100:
            problems.append("价格需核实")
        if db.scalar(
            select(CommunityItem.id).where(
                CommunityItem.id != r.id,
                CommunityItem.owner_id == r.owner_id,
                CommunityItem.title == r.title,
                CommunityItem.status != "off",
            )
        ):
            problems.append("同一发布人重复标题")
        if r.kind == "house":
            problems.append("需线下核验出租授权")
        kind = community.ITEM_CATEGORIES.get(r.category, "其他")
        facts = dict(分类=kind, 价格分=r.price_fen, 图片数=len(r.photos or []))
        title = r.title
        detail = f"{kind} · ¥{r.price_fen / 100:.2f} · {r.description[:300]}"
    elif topic == "houses":
        house = db.get(House, r.house_id)
        matches = db.scalars(select(Resident).where(Resident.house_id == r.house_id, Resident.phone == r.phone)).all()
        if not matches:
            problems.append("台账未登记，需核验产权或租赁证明")
        elif len(matches) != 1 or matches[0].name.strip() != r.name:
            problems.append("台账信息冲突")
        else:
            problems.append("台账姓名及号码一致，仍须人工核实")
        if (
            db.scalar(
                select(func.count())
                .select_from(HouseApplication)
                .where(HouseApplication.phone == r.phone, HouseApplication.status == "pending")
            )
            > 1
        ):
            problems.append("同一手机号存在多套待审申请")
        title = house.label
        detail = r.name[:1] + "** · 手机尾号 " + r.phone[-4:]
        facts = dict(台账匹配数=len(matches))
    else:
        skills = "、".join(community.TALENT_SKILLS.get(k, "其他") for k in r.skills)
        problems = flags(r.intro)
        if not skills or len(r.intro.strip()) < 8:
            problems.append("技能或经历说明不充分")
        if not r.service_area:
            problems.append("缺少服务范围")
        if re.search("燃气|电工|医疗|护理|高空|针灸", r.intro):
            problems.append("需核验专业资质")
        title = skills or "未填写技能"
        detail = f"¥{r.price_fen / 100:.2f}/{r.price_unit} · {r.intro[:300]}"
        facts = dict(技能=skills, 价格分=r.price_fen, 上门=r.accepts_home)
    advice = "；".join(problems) or "未发现明显文字风险，请复核原始材料"
    actions = []
    if r.status == "pending":
        if "台账信息冲突" not in problems:
            actions.append(action("approve", "审核通过", r))
        actions.append(action("reject", "驳回申请", r))
    if topic == "items" and r.photos:
        advice += "；照片请人工核对图文一致性"
    return card(f"#{r.id} {title}", detail + "\n" + advice, dict(**facts, 预审=advice), actions, images=images)


def ticket_card(db, staff, r):
    status = tickets.TICKET_STATUS.get(r.status, r.status)
    urgency = tickets.URGENCY.get(r.urgency, r.urgency)
    late = r.status in tickets.OPEN_STATUSES and r.due_at < utcnow()
    details = f"{status} · {urgency} · 截止 {cn_iso(r.due_at)[:16].replace('T', ' ')}" + (" · 已超时" if late else "")
    actions = []
    if r.status == "pending" and staff.role in {"admin", "manager", "supervisor"}:
        for worker, count in recommend_workers(db, r.category)[:3]:
            actions.append(action("assign", f"派给{worker.name}（在手 {count} 单）", r, worker=worker.id))
        details += "\n按技能、当日排班和在手工单推荐" if actions else "\n没有技能匹配且在岗的师傅，请人工调度"
    return card(
        f"#{r.id} {r.no} · {r.title}",
        details,
        dict(分类=r.category, 状态=status, 优先级=urgency, 已超时=late, 可选师傅数=len(actions)),
        actions,
    )


def complaint_card(r):
    legacy = isinstance(r, Complaint)
    source = "case" if legacy else "report"
    name = (complaints if legacy else gov).CATEGORIES.get(r.category, "其他")
    text = r.content if legacy else r.text
    status = (complaints if legacy else gov).STATUSES[r.status]
    risk = "紧急，建议立即人工介入" if re.search("伤人|漏电|火灾|燃气|困人|威胁|受伤", text) else "常规跟进"
    actions = []
    if r.status == "submitted":
        actions.append(action("accept", "受理", r, source=source))
    if r.status in ("accepted", "processing") or (legacy and r.status == "submitted"):
        actions.append(action("reply", "发送回复", r, source=source))
    if r.status in ("accepted", "processing", "replied"):
        actions.append(action("finish", "办结", r, source=source))
    return card(
        f"{'投诉' if legacy else '报事'} #{r.id} · {name} · {status}",
        text[:300] + "\n" + risk + (" · 公开回复" if not legacy and r.public else " · 非公开"),
        dict(
            类别=name,
            状态=status,
            风险=risk,
            关键词=[
                k
                for k in ("噪音", "停车", "卫生", "垃圾", "漏水", "电梯", "扰民", "维修", "绿化", "收费", "路灯")
                if k in text
            ],
        ),
        actions,
    )


def policies(db, q):
    terms = re.findall(r"[\u4e00-\u9fff]{2,}|[RE]\d{4}", q)
    terms = {t[i : i + 2] for t in terms for i in range(len(t) - 1)} - {
        "政策",
        "查询",
        "解读",
        "哪些",
        "帮我",
        "一下",
        "关于",
        "申请",
        "材料",
        "办理",
        "条件",
        "怎么",
        "居民",
        "可以",
        "有效",
        "目前",
        "相关",
        "查看",
        "有什么",
        "补贴政策",
    }
    focused = {
        x
        for x in terms
        if x
        in (
            "老人",
            "老年",
            "高龄",
            "失业",
            "就业",
            "残疾",
            "低保",
            "医保",
            "养老",
            "生育",
            "住房",
            "儿童",
            "退役",
            "创业",
            "困难",
            "教育",
        )
    }
    if focused.intersection({"老人", "老年", "高龄"}):
        focused.update(["老人", "老年", "高龄"])
    code = re.search(r"[RE]\d{4}", q, re.I)
    found = []
    for p in published_for_residents(db):
        if p.effective_from > cn_today():
            continue
        if code and p.code != code[0].upper():
            continue
        if "到期" in q and (not p.effective_to or p.effective_to > cn_today() + timedelta(days=30)):
            continue
        text = p.name + p.topic + p.summary + p.eligibility
        if focused and not any(x in text for x in focused):
            continue
        score = sum((3 if x in p.name else 1) for x in terms if x in text)
        if re.search("补贴|补助", q) and not re.search("补贴|补助|津贴", text):
            continue
        found.append((score, p))
    return [
        p
        for n, p in sorted(found, key=lambda x: -x[0])
        if n
        or code
        or not re.sub(
            r"帮我|查询|一下|查|看|所有|目前|有哪些|全部|居民|社区|政策|有效|到期|最近|即将|的|库|[，。？? ]", "", q
        )
    ]


def policy_card(p):
    facts = dict(
        编号=p.code,
        政策=p.name,
        对象=p.eligibility[:350],
        标准=p.benefit[:280],
        生效=str(p.effective_from),
        截止=str(p.effective_to or "长期有效"),
        申报期=f"{p.apply_from or '未注明'} 至 {p.apply_to or '未注明'}",
        材料="、".join(x.name for x in p.materials)[:300],
        办理="、".join(x.name for x in p.channels)[:180],
        发文单位=p.issuer,
    )
    return card(
        p.code + " · " + p.name,
        "\n".join(f"{k} · {v}" for k, v in list(facts.items())[2:] if v),
        facts,
        url=p.url if p.url.startswith(("https://", "http://")) else "",
    )


def scope(topic, q):
    if topic == "policy":
        return "居民政策 · 已上架且在有效期内"
    if topic == "general":
        return "当前待办，指标可能重叠"
    if topic == "notices":
        return "仅生成文案，确认后才发布"
    filters = re.findall(r"#\s*\d{1,9}|\d{1,4}\s*(?:栋|号楼)|今天|今日|昨天|本周|这周|本月", q)
    if topic == "tickets":
        labels = re.findall(r"超时|逾期|紧急|待派|未派|已完成|全部|BX\d+", q, re.I)
        if not labels and "#" not in q:
            labels = ["未结工单"]
        filters.extend(labels + [k for k in tickets.CATEGORIES if k in q])
    elif topic == "complaints":
        filters.extend(re.findall("待受理|已办结|全部|停车|噪音|路灯|漏水|垃圾|电梯", q) or ["未办结"])
    else:
        filters.extend(re.findall("已通过|已上架|已驳回", q) or ["待审核"])
    return "筛选 · " + " / ".join(filters) if filters else "按记录查询"


def query(db, staff, topic, q, offset):
    if topic == "general":
        rows = []
        for name, cls, condition in [
            ("待派工单", Ticket, Ticket.status == "pending"),
            ("超时未结工单", Ticket, (Ticket.status.in_(tickets.OPEN_STATUSES)) & (Ticket.due_at < utcnow())),
            ("待受理报事", GovReport, GovReport.status == "submitted"),
            ("待受理投诉", Complaint, Complaint.status == "submitted"),
            ("商品待审", CommunityItem, CommunityItem.status == "pending"),
            ("房屋待审", HouseApplication, HouseApplication.status == "pending"),
            ("达人待审", CommunityTalent, CommunityTalent.status == "pending"),
        ]:
            if cls in (CommunityTalent, CommunityItem, HouseApplication) and staff.role not in ("admin", "manager"):
                continue
            count = db.scalar(select(func.count()).select_from(cls).where(condition))
            rows.append(card(name, str(count) + " 条", dict(指标=name, 记录数=count)))
        return len(rows), rows
    if topic == "notices":
        return 0, []
    authorize(staff, topic)
    if topic == "policy":
        rows = policies(db, q)
        return len(rows), [policy_card(r) for r in rows[offset : offset + LIMIT]]
    key = re.search(r"#\s*(\d{1,9})", q)
    today = cn_today()
    since = None
    if "今天" in q or "今日" in q:
        since = today
    elif "昨天" in q:
        since = today - timedelta(days=1)
    elif "本周" in q or "这周" in q:
        since = today - timedelta(days=today.weekday())
    elif "本月" in q:
        since = today.replace(day=1)

    building = re.search(r"(\d{1,4})\s*(?:号楼|栋)", q)

    def base(cls):
        stmt = select(cls)
        if key:
            stmt = stmt.where(cls.id == int(key[1]))
        if since:
            stmt = stmt.where(cls.created_at >= cn_day_start(since))
            if "昨天" in q:
                stmt = stmt.where(cls.created_at < cn_day_start(today))
        if building:
            number = building[1]
            names = [number, number + "栋", number + "号楼"]
            houses = select(House.id).join(Building).where(Building.name.in_(names))
            if cls == GovReport:
                stmt = stmt.where(GovReport.building.in_(names))
            elif cls in (Complaint, Ticket, HouseApplication):
                stmt = stmt.where(cls.house_id.in_(houses))
            else:
                who = CommunityItem.owner_id if cls == CommunityItem else CommunityTalent.resident_id
                stmt = stmt.where(who.in_(select(Resident.id).where(Resident.house_id.in_(houses))))
        return stmt

    if topic == "complaints":
        rows = []
        total = 0
        for cls, closed in [(GovReport, "done"), (Complaint, "closed")]:
            if key and (("报事" in q and cls == Complaint) or ("投诉单" in q and cls == GovReport)):
                continue
            stmt = base(cls)
            if "已办结" in q:
                stmt = stmt.where(cls.status == closed)
            elif "全部" not in q:
                stmt = stmt.where(cls.status != closed)
            if "待受理" in q:
                stmt = stmt.where(cls.status == "submitted")
            for word in ("停车", "噪音", "路灯", "漏水", "垃圾", "电梯"):
                if word in q:
                    text = GovReport.text if cls == GovReport else Complaint.content
                    stmt = stmt.where(text.contains(word))
            total += db.scalar(select(func.count()).select_from(stmt.subquery()))
            rows.extend(db.scalars(stmt.order_by(cls.created_at.desc(), cls.id.desc()).limit(offset + LIMIT)))
        rows.sort(key=lambda r: r.created_at, reverse=True)
        return total, [complaint_card(r) for r in rows[offset : offset + LIMIT]]
    cls = MODELS[topic]
    stmt = base(cls)
    if topic == "tickets":
        no = re.search(r"BX\d+", q, re.I)
        if no:
            stmt = stmt.where(Ticket.no == no[0].upper())
        for category in tickets.CATEGORIES:
            if category in q:
                stmt = stmt.where(Ticket.category == category)
        if "超时" in q or "逾期" in q:
            stmt = stmt.where(Ticket.due_at < utcnow(), Ticket.status.in_(tickets.OPEN_STATUSES))
        if "紧急" in q:
            stmt = stmt.where(Ticket.urgency.in_(("urgent", "critical")))
        if "已完成" in q:
            stmt = stmt.where(Ticket.status == "done")
        elif "待派" in q or "未派" in q:
            stmt = stmt.where(Ticket.status == "pending")
        elif "全部" not in q and not key and not no:
            stmt = stmt.where(Ticket.status.in_(tickets.OPEN_STATUSES))
        stmt = stmt.order_by(Ticket.due_at, Ticket.id)
    else:
        state = "pending"
        if "已通过" in q or "已上架" in q:
            state = {"items": "available", "houses": "approved", "talents": "active"}[topic]
        if "已驳回" in q:
            state = "off" if topic == "talents" else "rejected"
        stmt = stmt.where(cls.status == state).order_by(cls.id.desc())
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    rows = db.scalars(stmt.offset(offset).limit(LIMIT))
    return total, [ticket_card(db, staff, r) if topic == "tickets" else review_card(db, topic, r) for r in rows]
