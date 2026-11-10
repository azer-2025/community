"""客服投诉工单的演示数据：用 care 里同一套流转函数按时间回放。

- 差评、超时、居民来电投诉服务商的：订单回放时已经由系统补了工单，这里接着回放客服联系居民、回访。
- 另外按场景登记十几张：AI 答错、设备故障、物业问题、隐私、12345 转办、催办并单、撤诉、回访没接通……
所有动作排进一条时间线，执行前先跑 care.tick(那一刻)，超时升级、处理方结果同步都按当时的时间算。
"""

import random
from collections.abc import Callable
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import care, rules
from .fulfil import current_period, period_range
from .models import Agent, Community, Complaint, ServiceOrder, Ticket
from .timeutil import CN

CS = "赵敏"  # 客服
BOSS = "陈静"  # 主管（管理员）
CONTACT_NOTE = "已电话联系居民，核实了情况，说明已转给负责的一方处理，处理完会回访"


def seed_care(db: Session, now: datetime) -> None:
    rc = random.Random(23)  # 和订单回放分开，改这里不影响订单和 SLA
    plan: list[tuple[datetime, Callable[[datetime], None]]] = []

    def at(t: datetime, fn: Callable[[datetime], None]) -> None:
        if t < now:
            plan.append((t, fn))

    month_start, _ = period_range(current_period(now))

    # 1) 系统补登的工单（来自服务商投诉）：客服联系居民，那边结案后回访；本月的单里最近结案的那张回访不满意，退回重办（上月的单已出 SLA，不再动）
    auto = list(db.scalars(select(Ticket).order_by(Ticket.id)))
    redo = max(
        (t for t in auto if care.complaint_of(t).closed_at and t.order.closed_at >= month_start),
        key=lambda t: care.complaint_of(t).closed_at,
        default=None,
    )
    for t in auto:
        r = rc.random()
        delay = timedelta(minutes=rc.randint(10, 150)) if r < 0.95 else timedelta(hours=rc.uniform(4.5, 7))
        at(t.created_at + delay, lambda when, t=t: t.responded_at or care.contact(db, t, CONTACT_NOTE, CS, when))
        c = care.complaint_of(t)
        if not (c and c.closed_at):
            continue
        v = c.closed_at + timedelta(hours=rc.uniform(1, 20))
        if t is redo:
            v = min(v, now - timedelta(hours=2))
            at(v, lambda when, t=t: _visit(db, t, 2, "居民说服务商只道了歉，问题没解决，要求重新处理", when))
        elif rc.random() < 0.12:
            for k in range(rules.VISIT_MAX_TRIES):
                at(v + timedelta(hours=3 * k), lambda when, t=t: _visit(db, t, None, "电话没人接", when))
        else:
            at(v, lambda when, t=t, s=rc.choice([5, 5, 4, 4, 3]): _visit(db, t, s, "", when))

    # 2) 客服登记的各类投诉
    comms = list(db.scalars(select(Community).where(Community.active).order_by(Community.id)))
    agent = {a.code: a.id for a in db.scalars(select(Agent))}
    day = (now + CN).replace(hour=0, minute=0, second=0, microsecond=0) - CN  # 今天 0 点（北京）

    def when(days_ago: int, hour: float) -> datetime:
        return day - timedelta(days=days_ago) + timedelta(hours=hour)

    def order(cat: str) -> ServiceOrder | None:
        """本月完成、没投诉过的单"""
        rows = db.scalars(
            select(ServiceOrder)
            .where(
                ServiceOrder.category == cat,
                ServiceOrder.status == "closed",
                ServiceOrder.closed_at >= month_start,
                ServiceOrder.closed_at < now - timedelta(days=3),
            )
            .order_by(ServiceOrder.closed_at.desc())
        )
        return next((o for o in rows if not db.scalar(select(Complaint.id).where(Complaint.order_id == o.id))), None)

    def ticket(t0: datetime, ch: str, typ: str, ci: int, name: str, phone: str, text: str, steps, **kw) -> None:
        """登记一张，steps：(登记后多少小时, 动作)"""
        box: dict = {}

        def reg(w: datetime) -> None:
            box["t"], _ = care.register(
                db,
                channel=ch,
                type_=typ,
                community_id=comms[ci].id,
                resident=name,
                phone=phone,
                content=text,
                actor=CS,
                at=w,
                **kw,
            )

        at(t0, reg)
        for h, fn in steps:
            at(t0 + timedelta(hours=h), lambda w, fn=fn: fn(box["t"], w))

    contact = lambda note=CONTACT_NOTE: lambda t, w: care.contact(db, t, note, CS, w)  # noqa: E731
    route = lambda target, who=CS, **kw: lambda t, w: care.route(db, t, target, who, w, **kw)  # noqa: E731
    reply = lambda res: lambda t, w: care.sim_reply(db, t, res, w)  # noqa: E731
    finish = lambda res, who=CS: lambda t, w: care.finish_self(db, t, res, who, w)  # noqa: E731
    visit = lambda s, note="", gov="": lambda t, w: _visit(db, t, s, note, w, gov)  # noqa: E731

    def fix_feedback(solution: str):
        def fn(t: Ticket, w: datetime) -> None:
            f = t.feedback
            f.status, f.resolution, f.solution, f.updated_at = "fixed", "kb", solution, w

        return fn

    ticket(
        when(8, 9.5),
        "mini",
        "AI 回答问题",
        0,
        "陈奶奶",
        "13907150211",
        "问高龄津贴怎么领，AI 说要去街道办，其实社区党群服务中心就能办，白跑了一趟",
        [
            (0.3, route("ai", tag="outdated")),
            (0.5, contact()),
            (26, fix_feedback("知识库《高龄津贴申领指南》更新为 2026 版：80 岁以上在社区党群服务中心就能办")),
            (29, visit(5, "居民说现在问 AI 答对了")),
        ],
        agent_id=agent["policy-qa"],
    )
    ticket(
        when(2, 15),
        "app",
        "AI 回答问题",
        2,
        "周女士",
        "13886020417",
        "问这周停水通知，AI 给的是上个月的停水时间",
        [(0.4, contact()), (0.5, route("ai", tag="outdated"))],
        agent_id=agent["repair-helper"],
    )
    ticket(
        now - timedelta(hours=3),
        "phone",
        "AI 回答问题",
        3,
        "黄先生",
        "15927330866",
        "问垃圾分类积分怎么兑换，AI 回答的是怎么分类，答非所问",
        [],
        agent_id=agent["policy-qa"],
    )
    ticket(
        when(1, 7.5),
        "grid",
        "设备故障",
        1,
        "吴爷爷",
        "13317180932",
        "3 栋单元门禁人脸识别不了，老人早上买菜回来进不去门",
        [
            (0.2, contact("网格员已陪老人进门，告知会尽快修好")),
            (0.3, route("device")),
            (3, reply("已远程重启门禁，并给吴爷爷重新录入人脸")),
        ],
    )
    ticket(
        when(4, 10),
        "phone",
        "设备故障",
        4,
        "孙阿姨",
        "18971126503",
        "家里的 AI 陪伴音箱连不上网，老人说听不到吃药提醒了",
        [(0.6, contact()), (0.7, route("device"))],
    )
    ticket(
        when(6, 9),
        "gov",
        "物业问题",
        3,
        "刘先生",
        "13554117720",
        "（12345 转办）楼道堆放杂物多次反映没人管，消防通道被堵",
        [
            (1, contact("已联系居民，说明已转物业清理，2 天内给结果")),
            (1.2, route("property")),
            (22, reply("物业已清理 6 栋楼道杂物，张贴禁止堆放告示，纳入每日巡查")),
            (25, visit(4, "居民说清理了，希望保持", "已协调物业清理楼道杂物并纳入每日巡查，回访居民满意")),
        ],
    )
    ticket(
        when(2, 19),
        "app",
        "物业问题",
        0,
        "赵女士",
        "13995520186",
        "地下车库 B 区有两盏灯坏了一个多星期，晚上很黑",
        [(1.5, contact()), (1.6, route("property"))],
    )
    ticket(
        when(4, 20),
        "grid",
        "物业问题",
        2,
        "郑先生",
        "13720391845",
        "楼上装修噪音太大，晚上 10 点还在打钻",
        [
            (0.5, contact()),
            (0.6, route("property")),
            (5, lambda t, w: care.withdraw(db, t, "居民说邻居已经停工道歉了，不再追究", CS, w)),
        ],
    )
    ticket(
        when(5, 14),
        "phone",
        "隐私安全",
        0,
        "何先生",
        "18607160573",
        "接到陌生电话，对方能报出我家门牌号和我在平台上买过的服务，怀疑信息泄露",
        [
            (0.3, contact("已安抚居民，提醒不要转账，告知主管在查")),
            (0.5, route("self", BOSS)),
            (
                20,
                finish("查了近 30 天这户的数据访问记录，平台侧没有异常调取；已提醒居民防诈骗，并报社区民警备案", BOSS),
            ),
            (23, lambda t, w: care.visit(db, t, True, 4, "居民表示理解", BOSS, w, admin=True)),
        ],
    )
    ticket(
        when(1, 16),
        "mini",
        "隐私安全",
        4,
        "林女士",
        "13871094426",
        "小程序报修记录里能看到别人家上传的照片",
        [(0.4, contact("已截图留证，告知技术在查")), (0.6, route("self", BOSS))],
    )
    ticket(
        when(7, 11),
        "app",
        "其他",
        4,
        "钱爷爷",
        "13026375590",
        "希望 AI 助手能听懂武汉话，普通话说不标准它总是听错",
        [
            (1, contact("已记下需求")),
            (1.1, route("self")),
            (2, finish("已记为产品需求，转产品运营评估方言识别")),
            (5, visit(None, "电话没人接")),
            (9, visit(None, "电话没人接")),
            (26, visit(None, "电话没人接")),
        ],
    )
    o = order("家政保洁")
    if o:
        ticket(
            when(3, 10),
            "gov",
            "服务质量",
            next(i for i, c in enumerate(comms) if c.id == o.community_id),
            o.resident,
            "13667125508",
            f"（12345 转办）{o.service}时保洁员把阳台的花盆打碎了，说好赔偿到现在没人管",
            [(0.8, contact()), (1, route("provider"))],
            order_id=o.id,
        )
    o = order("家电维修")
    if o:
        ci = next(i for i, c in enumerate(comms) if c.id == o.community_id)
        text = f"{o.service}说好 ¥{o.amount:g}，上门后又加收 200 的配件费，没给发票"
        args = ("phone", "收费争议", ci, o.resident, "15071358824")
        ticket(when(1, 9), *args, text, [(0.5, contact())], order_id=o.id)
        ticket(when(1, 15), *args, "又打电话来问加收配件费的事怎么还没处理", [], order_id=o.id)  # 并单催办
        ticket(when(0, 9), *args, "第三次打电话，说再不处理就打 12345", [], order_id=o.id)
    o = order("托育托管")
    if o:
        ticket(
            now - timedelta(minutes=50),
            "phone",
            "服务质量",
            next(i for i, c in enumerate(comms) if c.id == o.community_id),
            o.resident,
            "13995617730",
            "托管班老师中午没看住孩子，孩子在走廊摔了一跤，膝盖擦破了",
            [(0.2, contact("已安抚家长，告知马上联系托育机构核实"))],
            order_id=o.id,
        )

    for t0, fn in sorted(plan, key=lambda x: x[0]):
        care.tick(db, t0)
        fn(t0)
    care.tick(db, now)
    db.flush()


def _visit(db: Session, t: Ticket, score: int | None, note: str, w: datetime, gov: str = "") -> None:
    """回访：升级了的由主管回访办结"""
    care.tick(db, w)
    if t.status != "visit":
        return
    boss = t.escalated
    care.visit(db, t, score is not None, score, note, BOSS if boss else CS, w, admin=boss, gov_reply=gov)
