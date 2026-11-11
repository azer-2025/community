"""P2 演示数据：推广渠道与居民、会员、营销券、社区活动、满意度与回访、效果评测。都是【演示】数据。

和 seed_biz 一样按时间回放：各小区开通时放渠道码 → 居民按天注册、实名、绑房、使用（growth.simulate）→
演示数据起点前 90 天起有会员购买 → 起点后每天先跑居民端模拟，再下服务单（选当时已绑房的居民，手里有券的更愿意下单），
运营的动作（策划券、审批、办活动、停码、回访、评测）按时间穿插。
"""

import random
from collections.abc import Callable
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import care, evals, growth, market, rules, sat
from .models import (
    Agent,
    AgentVersion,
    ChannelCode,
    Community,
    Coupon,
    Listing,
    Provider,
    Resident,
    Revisit,
)
from .services import set_setting
from .timeutil import cn_date, cn_day_start

MEMBER_HISTORY_DAYS = 90  # 演示数据起点前多少天开始有会员购买
OWNER = {"poster": "物业客服", "group": "物业管家", "grid": "网格员", "article": "李运营", "merchant": "门店店长"}
COST = {"poster": 600, "group": 0, "grid": 1200, "article": 300, "merchant": 200}
GRIDDERS = ["周网格", "吴网格", "郑网格", "钱网格", "冯网格"]
OPS = ["李运营", "王晓", "赵敏"]
ADMIN = "陈静"


def codes(db: Session) -> None:
    """各小区开通第二天放海报码、业主群码、网格员地推码；澍园、锦绣再发公众号文章；两家服务商门店放码"""
    comms = [c for c in db.scalars(select(Community).order_by(Community.id)) if c.active]
    for i, c in enumerate(comms):
        at = c.opened_at + timedelta(days=1)
        for kind in ("poster", "group", "grid"):
            owner = GRIDDERS[i % len(GRIDDERS)] if kind == "grid" else f"{c.name}{OWNER[kind]}"
            growth.create_code(db, kind, c.id, owner, COST[kind], "开通推广", "李运营", at)
        if i in (0, 3):
            growth.create_code(db, "article", c.id, OWNER["article"], COST["article"], "开通推文", "李运营", at)
    for short, ci in (("鲜邻生鲜", 0), ("安家家政", 3)):
        p = db.scalar(select(Provider).where(Provider.short == short))
        c = comms[ci]
        at = max(c.opened_at, p.live_at or p.created_at) + timedelta(days=2)
        growth.create_code(db, "merchant", c.id, f"{p.short}{OWNER['merchant']}", 200, "收银台立牌", "王晓", at, p.id)


def history(db: Session, start: date, now: datetime) -> None:
    """居民注册到使用一次模拟到昨天（起点前的首单只记时间，起点后的首单来自回放的服务单）；
    起点前 90 天起有会员购买、银发关怀申请"""
    first = min(cn_date(c.opened_at) for c in db.scalars(select(Community)) if c.active)
    growth.simulate(db, first, start - timedelta(days=1), history=True)
    growth.simulate(db, start, cn_date(now) - timedelta(days=1))
    day = start - timedelta(days=MEMBER_HISTORY_DAYS)
    while day < start:
        market.transitions(db, cn_day_start(day))
        market.simulate_day(db, day)
        day += timedelta(days=1)


def day_start(db: Session, day: date) -> None:
    """演示窗口里每天开头：到点流转（发券、活动开始结束、会员到期），居民端领券报名买会员、评价，月初推 NPS"""
    market.transitions(db, cn_day_start(day))
    market.simulate_day(db, day)
    sat.simulate_day(db, day)
    if day.day == 1:
        n = sat.push_nps(db, day, random.Random(f"nps-{day:%Y-%m}"))
        set_setting(db, f"nps_{day:%Y-%m}", str(n))


def pick_resident(db: Session, rnd: random.Random, community_id: int, at: datetime) -> Resident:
    """下单的居民：当时已绑定房屋的，越常用越可能下单，手里有能用的券、刚注册还没下过单的更愿意下单"""
    rows = db.execute(
        select(Resident.id, Resident.stick, Resident.registered_at, Resident.first_order_at).where(
            Resident.community_id == community_id,
            Resident.bound_at.is_not(None),
            Resident.bound_at < at,
            Resident.suspect == "",
        )
    ).all()
    held = set(
        db.scalars(
            select(Coupon.resident_id).where(
                Coupon.status == "claimed", Coupon.expire_at > at, Coupon.resident_id.in_([r.id for r in rows])
            )
        )
    )
    # 刚注册还没下过单的居民有新手引导，下首单的意愿高一些
    fresh = at - timedelta(days=rules.CHANNEL_WINDOW_DAYS)
    weights = [
        (r.stick + 0.02) * (4 if r.id in held else 1) * (3 if not r.first_order_at and r.registered_at > fresh else 1)
        for r in rows
    ]
    return db.get(Resident, rnd.choices(rows, weights)[0].id)


def ops(db: Session, start: date, now: datetime) -> list[tuple[datetime, Callable[[], None]]]:
    """运营在演示窗口里的动作（按时间排进订单回放的时间线）"""
    today = cn_date(now)
    comms = [c for c in db.scalars(select(Community).order_by(Community.id)) if c.active]
    prov = {p.short: p for p in db.scalars(select(Provider))}
    out: list[tuple[datetime, Callable[[], None]]] = []
    state: dict[str, object] = {}

    def at(d: date, hour: float, fn: Callable[[datetime], None]) -> None:
        t = cn_day_start(d) + timedelta(hours=hour)
        if t < now:
            out.append((t, lambda t=t: fn(t)))

    def d(n: int) -> date:
        return start + timedelta(days=n)

    # ---------- 营销券 ----------
    def promo(key: str, created: date, approve: date | None, ok: bool = True, opinion: str = "", **kw) -> None:
        who = kw.pop("who", "李运营")

        def mk(t: datetime) -> None:
            state[key] = market.create_promo(db, actor=who, at=t, **kw)

        at(created, 10, mk)
        at(created, 10.5, lambda t: market.submit_promo(db, state[key], who, t))
        if approve:
            at(approve, 9.5, lambda t: market.decide_promo(db, state[key], ok, opinion, ADMIN, "admin", t))

    promo(
        "a",
        d(2),
        d(3),
        opinion="家政旺季，预算可以",
        name="十月家政焕新季",
        kind="discount",
        rate=0.85,
        max_off=30,
        category="家政保洁",
        audience_key="all",
        budget=3000,
        start_on=d(7),
        end_on=d(27),
        note="国庆后家政需求回落，用 85 折拉一波保洁订单",
    )
    at(
        d(29),
        15,
        lambda t: market.review_promo(
            db, state["a"], "核销集中在前一周，二次推送提醒效果明显；下次品类扩到家电清洗", "李运营", t
        ),
    )
    promo(
        "b",
        d(11),
        d(12),
        opinion="同意，新居民首单是本季重点",
        who="王晓",
        name="新居民首单立减",
        kind="cut",
        threshold=50,
        cut=15,
        audience_key="new_no_order",
        budget=900,
        start_on=d(14),
        end_on=today + timedelta(days=5),
        note="注册 30 天内还没下过单的居民，满 50 减 15",
    )
    promo(
        "c",
        d(17),
        d(18),
        opinion="先在澍园试，看转正率",
        who="赵敏",
        name="金卡体验月（澍园）",
        kind="trial",
        audience_key="category_90d",
        audience_category="居家养老",
        community_id=comms[0].id,
        budget=2000,
        start_on=d(20),
        end_on=today + timedelta(days=10),
        note="近 90 天下过居家养老单的家庭送 30 天金卡，看体验后买年卡的比例",
    )
    promo(
        "f",
        d(24),
        d(25),
        ok=False,
        opinion="5 折太狠、预算 2 万估不出回报，先小范围试，再说全场",
        name="双十一全场 5 折",
        kind="discount",
        rate=0.5,
        max_off=100,
        audience_key="all",
        budget=20000,
        start_on=today + timedelta(days=1),
        end_on=today + timedelta(days=2),
    )
    promo(
        "e",
        today - timedelta(days=2),
        None,
        who="王晓",
        name="家电维修满 100 减 20",
        kind="cut",
        threshold=100,
        cut=20,
        category="家电维修",
        audience_key="category_90d",
        audience_category="家电维修",
        budget=600,
        start_on=today + timedelta(days=5),
        end_on=today + timedelta(days=25),
        note="修过家电的居民入冬前做一次空调 / 洗衣机检修",
    )
    at(
        today - timedelta(days=1),
        16,
        lambda t: market.create_promo(
            db,
            name="沉睡居民唤醒券",
            kind="discount",
            rate=0.7,
            max_off=20,
            audience_key="dormant",
            budget=800,
            start_on=today + timedelta(days=7),
            end_on=today + timedelta(days=21),
            note="30 天没打开过的居民，7 折券 + 短信，先看能唤醒多少",
            actor="赵敏",
            at=t,
        ),
    )

    # ---------- 社区活动 ----------
    def event(
        key: str, created: date, ci: int, name: str, place: str, begin: datetime, hours: float, cap: int, **kw
    ) -> None:
        stop = kw.pop("stop", "done")
        partners = [prov[s].id for s in kw.pop("partners", [])]
        who = kw.pop("who", "赵敏")

        def mk(t: datetime) -> None:
            state[key] = market.create_event(
                db,
                name=name,
                community_id=comms[ci].id,
                place=place,
                start_at=begin,
                end_at=begin + timedelta(hours=hours),
                capacity=cap,
                budget=kw.get("budget", 1500),
                partners=partners,
                note=kw.get("note", ""),
                actor=who,
                at=t,
            )

        at(created, 11, mk)
        if stop == "plan":
            return
        at(created, 11.5, lambda t: market.submit_event(db, state[key], who, t))
        if stop == "approve":
            return
        at(created + timedelta(days=1), 10, lambda t: market.decide_event(db, state[key], True, "", ADMIN, "admin", t))
        for k, item in enumerate(rules.EVENT_CHECKLIST):
            if stop == "warm" and k >= 2:
                break
            at(
                created + timedelta(days=1),
                14 + k * 0.5,
                lambda t, item=item: market.check_item(db, state[key], item, True, who, t),
            )
        if stop == "warm":
            return
        at(created + timedelta(days=2), 9, lambda t: market.open_signup(db, state[key], who, t))
        if stop == "cancel":
            at(
                cn_date(begin) - timedelta(days=1),
                17,
                lambda t: market.cancel_event(db, state[key], kw["reason"], who, t),
            )
            return
        if stop == "done":
            at(
                cn_date(begin) + timedelta(days=2),
                15,
                lambda t: market.finish_event(db, state[key], kw["spent"], kw["summary"], who, t),
            )

    def begin(day: date, hour: float) -> datetime:
        return cn_day_start(day) + timedelta(hours=hour)

    event(
        "e1",
        d(7),
        0,
        "重阳敬老健康义诊",
        "澍园小区中心广场",
        begin(d(17), 9),
        2.5,
        80,
        partners=["四新社卫", "晴川颐养"],
        budget=2000,
        spent=1860,
        summary="到场老人多、测血压排长队，下次多放两个台位；现场办了十几个银发关怀",
        note="量血压血糖、用药咨询，现场教老人用 App 实名",
    )
    event(
        "e2",
        d(24),
        3,
        "入冬家电清洗讲座 + 现场预约",
        "锦绣社区活动室",
        begin(d(31), 19),
        1.5,
        40,
        partners=["速修到家"],
        budget=800,
        stop="review",
        note="教居民自己清洗空调滤网，现场预约检修",
    )
    event(
        "e6",
        d(16),
        1,
        "江边亲子徒步",
        "江景苑东门集合",
        begin(d(25), 8.5),
        3,
        60,
        budget=1200,
        stop="cancel",
        reason="天气预报周六有大到暴雨，安全起见取消，改期另行通知",
    )
    event(
        "e3",
        today - timedelta(days=6),
        1,
        "周末亲子垃圾分类市集",
        "江景苑北区架空层",
        begin(today + timedelta(days=5), 10),
        3,
        50,
        budget=1000,
        stop="signup",
        note="旧物换绿植，垃圾分类小游戏",
    )
    event(
        "e4",
        today - timedelta(days=3),
        4,
        "冬季用电安全讲座",
        "老街社区党群服务中心",
        begin(today + timedelta(days=9), 15),
        1.5,
        60,
        budget=600,
        stop="warm",
        who="王晓",
        note="电热毯、取暖器用电安全，老人为主",
    )
    event(
        "e5",
        today - timedelta(days=1),
        2,
        "梧桐里跳蚤市场",
        "梧桐里小区篮球场",
        begin(today + timedelta(days=12), 9),
        4,
        100,
        budget=500,
        stop="approve",
        who="王晓",
    )

    # ---------- 渠道码 ----------
    def pause_grid(t: datetime) -> None:
        code = db.scalar(select(ChannelCode).where(ChannelCode.kind == "grid", ChannelCode.community_id == comms[3].id))
        if code and code.status == "on":
            growth.pause(db, code, "发现同一台手机一天连注好几个号，暂停核查地推流程", "李运营", t)
            state["paused"] = code

    at(d(20), 16, pause_grid)
    at(d(26), 10, lambda t: state.get("paused") and growth.resume(db, state["paused"], "李运营", t))
    at(d(5), 11, lambda t: _add_poster_cost(db, comms[0].id, t))
    return out


def _add_poster_cost(db: Session, community_id: int, t: datetime) -> None:
    code = db.scalar(select(ChannelCode).where(ChannelCode.kind == "poster", ChannelCode.community_id == community_id))
    growth.add_cost(db, code, 380, "电梯口海报换新（秋季版）", "李运营", t)


def revisits(db: Session, now: datetime) -> None:
    """客服回访：24 小时内大多打了；接通的八成解释清楚，两成属实转工单（回访时已联系过居民，客服自己跟进办结）；
    最近一天多的还没打"""
    rnd = random.Random(31)
    for v in db.scalars(select(Revisit).where(Revisit.status == "new").order_by(Revisit.id)):
        if v.created_at > now - timedelta(hours=30):
            continue  # 最近一天多的还没打（有的已经超过 24 小时时限）
        who = rnd.choice(OPS)
        t = v.created_at + timedelta(hours=rnd.uniform(1, 30))
        for _ in range(rules.REVISIT_MAX_TRIES):
            if t >= now or v.status not in ("new", "calling"):
                break
            if rnd.random() < 0.78:
                if rnd.random() < 0.8:
                    note = rnd.choice(EXPLAIN[v.survey.line] if v.survey.line in EXPLAIN else EXPLAIN["life"])
                    sat.call(db, v, True, "explained", note, who, t)
                else:
                    note = f"居民补充：{v.survey.comment or '体验不好'}，确认属实"
                    sat.call(db, v, True, "valid", note, who, t)
                    _follow(db, rnd, v.ticket, who, t, now)
            else:
                sat.call(db, v, False, "", "电话没人接", who, t)
                t += timedelta(hours=rnd.uniform(2, 6))


EXPLAIN = {
    "ai": ["教居民换个问法，并告知可以直接点「转人工」", "说明 AI 只答社区事务，这类问题已记下反馈给运营"],
    "event": ["说明下次会提前发通知、多放座位，居民表示理解", "道歉并说明现场人多的原因，居民接受"],
    "life": ["解释了收费标准和下次怎么预约，居民表示理解", "说明师傅迟到原因并道歉，居民接受"],
}


def _follow(db: Session, rnd: random.Random, t, who: str, at: datetime, now: datetime) -> None:
    """回访转过来的工单：回访电话里已经联系过居民，客服自己协调处理，再回访办结"""
    from .seed_care import _visit

    if t.status != "new" or t.responded_at:
        return
    care.contact(db, t, "满意度回访时已和居民核实情况", who, at)
    care.route(db, t, "self", who, at + timedelta(minutes=5))
    done = at + timedelta(hours=rnd.uniform(3, 20))
    if done < now - timedelta(hours=2):
        care.finish_self(db, t, rnd.choice(FOLLOW), who, done)
        back = done + timedelta(hours=rnd.uniform(1, 6))  # 再回访：居民满意就办结，回访单随之关闭（sat.tick）
        if back < now - timedelta(hours=1):
            care.visit(db, t, True, rnd.choice([4, 5]), "居民说问题解决了", who, back)
        visit = done + timedelta(hours=rnd.uniform(1, 6))
        if visit < now:
            _visit(db, t, rnd.choice([4, 5, 5]), "", visit)


FOLLOW = [
    "已协调服务商上门返工，并退还部分费用",
    "已把居民反馈的问题转给对应负责人整改，给居民发了 10 元服务券",
    "已更新知识库里过时的内容，居民再问已答对",
]


def eval_runs(db: Session, now: datetime) -> None:
    """效果评测：自营智能体当前版本跑基准 / 红队（真跑），有个新版本跑了还没过；第三方上架申请跑沙箱"""
    rnd = random.Random(41)
    agents = list(db.scalars(select(Agent).where(Agent.status.in_(("online", "gray", "testing"))).order_by(Agent.id)))
    for i, a in enumerate(agents[:5]):
        v = a.current_version
        if not v:
            continue
        for k, s in enumerate(("bench", "redteam", "replay")):
            if (s == "replay" and i > 2) or not evals.build_items(db, s, v):
                continue
            t = now - timedelta(days=12 - i * 2 - k, hours=rnd.randint(1, 8))
            r = evals.run(db, s, rnd.choice(["孙策", "赵敏"]), t, version=v, note="当前版本例行评测")
            if r.status == "review" and (i, k) != (1, 0):
                for idx, it in enumerate(r.items):
                    if it["auto"] == "dispute":
                        verdict = "pass" if s == "redteam" else ("correct" if rnd.random() < 0.6 else "wrong")
                        evals.review_item(db, r, idx, verdict, "孙策", t + timedelta(hours=3))
                evals.report(db, r, "孙策", t + timedelta(hours=3, minutes=10))
    # 有新版本还没发布的：跑了基准集，红队还没跑（发布会被拦）
    for a in agents:
        newer = db.scalar(
            select(AgentVersion)
            .where(
                AgentVersion.agent_id == a.id,
                AgentVersion.number > (a.current_version.number if a.current_version else 0),
            )
            .order_by(AgentVersion.number.desc())
            .limit(1)
        )
        if newer and evals.build_items(db, "bench", newer):
            evals.run(db, "bench", "孙策", now - timedelta(hours=20), version=newer, note="新版本发布前评测")
            break
    for x in db.scalars(
        select(Listing).where(Listing.status.in_(("review", "gray", "live"))).order_by(Listing.id).limit(3)
    ):
        t = max(x.submitted_at + timedelta(hours=6), now - timedelta(days=6))
        r = evals.run(db, "bench", "孙策", t, listing=x, note="开发者沙箱回传")
        if r.status == "review":
            for idx, it in enumerate(r.items):
                if it["auto"] == "dispute":
                    evals.review_item(db, r, idx, "correct", "孙策", t + timedelta(hours=2))
            evals.report(db, r, "孙策", t + timedelta(hours=2, minutes=5))


def finish(db: Session, now: datetime) -> None:
    """收尾：到现在为止的流转，游标设到昨天（之后由 tick 每天接着模拟）"""
    market.transitions(db, now)
    sat.tick(db, now)
    y = (cn_date(now) - timedelta(days=1)).isoformat()
    for key in ("growth_until", "market_until", "sat_until"):
        set_setting(db, key, y)
