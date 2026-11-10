"""服务交付与资金的演示数据：服务商表是空的时候灌一份。都是【演示】数据。

不直接写结果，而是用 fulfil / money 里同一套流转函数「按时间回放」：
上个月 1 日起每天有居民下单 → 派单 → 接单 / 拒单 / 超时 → 上门 → 完工 → 验收 → 评价 / 投诉，
再按规则出 SLA、算分润、走结算。所以页面上的数字都是规则真算出来的。
"""

import random
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import fulfil, money, onboard, qualify, rules, seed_growth
from .fulfil import current_period, period_range
from .models import Community, Complaint, ProfitBill, ProfitLine, Provider, ServiceOrder, Settlement, SlaResult
from .seed_care import seed_care
from .seed_eco import seed_eco
from .seed_pricing import seed_prices, seed_quota
from .timeutil import cn_at, cn_date, cn_day_start, utcnow

# 已上线的服务商：全称、简称、品类、覆盖小区（序号）、评分、上月等级、分成比例、在手上限、接入方式、申请日期、法人
PROVIDERS = [
    (
        "汉阳安家家政服务有限公司",
        "安家家政",
        "家政保洁",
        [1, 2, 3, 4, 5],
        4.8,
        "A",
        0.85,
        6,
        "api",
        "2026-08-12",
        "刘安",
    ),
    ("武汉速修到家维修服务部", "速修到家", "家电维修", [1, 2, 4], 4.3, "B", 0.85, 6, "api", "2026-08-15", "周建国"),
    ("晴川颐养居家养老服务中心", "晴川颐养", "居家养老", [1, 3, 5], 4.9, "A", 0.9, 6, "plugin", "2026-08-20", "陈秀兰"),
    ("四新街道社区卫生服务中心", "四新社卫", "健康医疗", [1, 2], 4.7, "A", 0.95, 6, "manual", "2026-09-02", "王海"),
    ("鲜邻生鲜便利店（澍园店）", "鲜邻生鲜", "生鲜商超", [1, 2], 4.6, "B", 0.92, 6, "plugin", "2026-09-04", "张丽"),
    (
        "江城洁净管道疏通工作室",
        "江城疏通",
        "管道疏通",
        [1, 2, 3, 4, 5],
        4.4,
        "B",
        0.85,
        6,
        "manual",
        "2026-09-06",
        "吴强",
    ),
    ("小橙子托育中心", "小橙子托育", "托育托管", [2, 4], 4.8, "B", 0.88, 4, "plugin", "2026-10-08", "肖橙"),
    ("邻里快送跑腿服务部", "邻里快送", "跑腿代办", [1, 2, 3, 4, 5], 4.5, "B", 0.85, 6, "api", "2026-09-08", "李达"),
    ("汉阳家电医生维修中心", "家电医生", "家电维修", [2, 3, 5], 4.6, "B", 0.85, 6, "api", "2026-09-10", "赵军"),
    ("洁到家保洁服务部", "洁到家", "家政保洁", [1, 4, 5], 4.5, "B", 0.85, 6, "manual", "2026-09-12", "孙丽华"),
]
TRIAL_PROVIDER = "小橙子托育中心"  # 10 月下旬才验收上线，现在还在试运营
TRIAL_AGO = 21  # 多少天前进入试运营

# 还在入驻流程里的申请：全称、简称、品类、覆盖小区、申请几天前、走到哪步、是否驳回、渠道、法人、从业人数
APPLICANTS = [
    ("汉阳惠民开锁服务部", "惠民开锁", "开锁换锁", [1, 3, 5], 20, "config", False, "门户自助", "赵军", 4),
    ("武汉暖居家电清洗有限公司", "暖居清洗", "家电清洗", [2, 4], 15, "sign", False, "门户自助", "孙丽华", 9),
    ("琴台老年助餐点", "琴台助餐", "老年助餐", [5], 12, "qual", False, "运营代录", "胡琴", 7),
    ("楚韵家庭康复护理站", "楚韵康复", "健康医疗", [3, 5], 9, "qual", True, "门户自助", "钱楚", 11),
    ("江滨宠物上门洗护", "江滨宠物", "宠物服务", [2], 7, "first", False, "门户自助", "江涛", 5),
    ("汉阳好帮手搬家公司", "好帮手搬家", "搬家货运", [1, 2, 4], 5, "first", True, "门户自助", "何勇", 20),
    ("四新便民洗衣房", "便民洗衣", "洗衣洗鞋", [1, 4], 3, "submit", False, "门户自助", "梅红", 3),
    ("晴川社区理发室", "晴川理发", "上门理发", [5], 2, "submit", False, "运营代录", "晴姐", 2),
]
# 服务商的「脾气」（按入驻顺序编号）：接单平均分钟、接单超时概率、拒单概率、迟到概率、完工超时概率、差评概率
PROFILE = {
    "p1": (4, 0.01, 0.02, 0.03, 0.02, 0.01),
    "p2": (12, 0.12, 0.06, 0.2, 0.12, 0.06),
    "p3": (5, 0.01, 0.01, 0.02, 0.02, 0.0),
    "p4": (6, 0.02, 0.02, 0.04, 0.02, 0.01),
    "p5": (3, 0.01, 0.03, 0.05, 0.03, 0.01),
    "p6": (8, 0.04, 0.04, 0.07, 0.05, 0.02),
    "p7": (5, 0.01, 0.02, 0.03, 0.02, 0.01),
    "p8": (4, 0.02, 0.03, 0.04, 0.03, 0.01),
    "p9": (9, 0.06, 0.05, 0.14, 0.1, 0.04),
    "p10": (7, 0.04, 0.05, 0.08, 0.05, 0.02),
}
# 各服务每天大约几单
DAILY = {
    "日常保洁 3 小时": 2.2,
    "深度保洁": 0.5,
    "空调清洗": 0.8,
    "空调不制冷检修": 0.5,
    "洗衣机维修": 0.5,
    "助浴上门": 0.8,
    "助餐送餐": 2.0,
    "上门测血压血糖": 0.8,
    "康复护理": 0.4,
    "生鲜到家": 1.6,
    "厨房下水道疏通": 0.6,
    "马桶疏通": 0.5,
    "临时托管 4 小时": 0.6,
    "代买药品": 0.8,
    "代取快递": 1.0,
}
SURNAMES = "王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗高"
BAD_WORDS = ["来晚了快一个小时，也没提前打招呼", "活干得很粗，角落都没弄", "修完第二天又坏了", "态度不好，嫌我们事多"]
LATE_WORDS = ["约好十点，十一点还没人来", "等了半天打电话也不接"]


def _poisson(rnd: random.Random, lam: float) -> int:
    n, p, limit = 0, 1.0, pow(2.718281828, -lam)
    while True:
        p *= rnd.random()
        if p < limit:
            return n
        n += 1


def _profile(o: ServiceOrder):
    return PROFILE[o.provider.code]


def _play(db: Session, rnd: random.Random, o: ServiceOrder, end: datetime) -> None:
    """把一单按服务商的脾气往下走，走到 end（现在）为止。"""

    def until(t: datetime) -> bool:
        return t < end

    # 抢单 / 人工的先派出去
    if o.status == "created":
        t = o.created_at + timedelta(minutes=rnd.randint(1, 6))
        if not until(t):
            return
        if o.mode == "grab" and not o.need_manual:
            if not any(c["score"] is not None for c in fulfil.candidates(db, o, t)):
                fulfil.tick(db, end)  # 没有能抢的服务商：留在抢单池，到点转系统派单 / 人工
                return
            fulfil.grab(db, o, t)
        else:
            best = next((c for c in fulfil.candidates(db, o, t) if not c["block"]), None)
            if not best:
                _nobody(db, o, t, end)
                return
            fulfil.assign(db, o, best["id"], "李运营", t)
    # 小概率居民在接单前取消
    if o.status == "dispatched" and rnd.random() < 0.03:
        t = o.dispatched_at + timedelta(minutes=rnd.randint(2, 10))
        if until(t):
            fulfil.cancel(db, o, rnd.choice(["临时有事不在家", "自己弄好了", "约错时间了"]), "居民（模拟）", t)
        return
    # 接单：可能超时（系统自动改派）、可能拒单，最多折腾三轮
    for _ in range(3):
        if o.status != "dispatched":
            break
        wait, p_timeout, p_reject, *_ = _profile(o)
        if rnd.random() < p_timeout:
            if not until(o.deadline_at + timedelta(minutes=1)):
                return
            fulfil.tick(db, o.deadline_at + timedelta(minutes=1))
            continue
        t = o.dispatched_at + timedelta(minutes=min(14, rnd.expovariate(1 / wait) + 0.5))
        if not until(t):
            return
        if rnd.random() < p_reject:
            fulfil.reject(db, o, rnd.choice(["师傅排不开", "距离太远", "这个型号不会修"]), t)
            continue
        fulfil.accept(db, o, t)
    if o.status == "created" and o.need_manual:
        t = (o.deadline_at or o.created_at) - timedelta(minutes=rnd.randint(2, 8))
        best = next((c for c in fulfil.candidates(db, o, t) if not c["block"]), None)
        if not best:
            _nobody(db, o, t, end)
            return
        if not until(t):
            return
        fulfil.assign(db, o, best["id"], "王晓", t)
        t = t + timedelta(minutes=rnd.randint(2, 9))
        if not until(t):
            return
        fulfil.accept(db, o, t)
    if o.status != "accepted":
        return
    *_, p_late, p_slow, p_bad = _profile(o)
    late = rnd.random() < p_late
    t = o.appointment_at + timedelta(minutes=rnd.randint(12, 55) if late else -rnd.randint(0, 12))
    if not until(t):
        return
    fulfil.arrive(db, o, t)
    minutes = rules.SERVICES[o.service][2]
    t = t + timedelta(minutes=minutes * (rnd.uniform(1.55, 1.9) if rnd.random() < p_slow else rnd.uniform(0.7, 1.2)))
    if not until(t):
        return
    fulfil.finish(db, o, t)
    # 居民验收：大多几小时内，少数不管（48 小时后系统自动验收）
    if rnd.random() < 0.85:
        t = t + timedelta(minutes=rnd.randint(10, 360))
        if not until(t):
            return
        fulfil.check(db, o, True, "", t)
        bad = rnd.random() < p_bad + (0.08 if o.late_arrival else 0)
        if rnd.random() < 0.7 or bad:
            t = t + timedelta(minutes=rnd.randint(5, 600))
            if not until(t):
                return
            stars = rnd.choice([1, 2]) if bad else rnd.choice([4, 5, 5, 5])
            fulfil.rate(db, o, stars, rnd.choice(BAD_WORDS) if bad else rnd.choice(["", "师傅很细心", "准时，好评"]), t)
    fulfil.tick(db, end)
    # 迟到的有一部分居民打电话投诉
    if o.late_arrival and o.status == "closed" and rnd.random() < 0.25 and o.provider:
        t = o.closed_at + timedelta(minutes=rnd.randint(10, 120))
        exists = db.scalar(select(Complaint.id).where(Complaint.order_id == o.id))
        if until(t) and not exists:
            fulfil.open_complaint(db, o, "resident", rnd.choice(LATE_WORDS), t)


def _nobody(db: Session, o: ServiceOrder, t: datetime, end: datetime) -> None:
    """没有服务商能接（都停派 / 满单）：运营半小时后致电居民取消"""
    t = max(t, o.created_at) + timedelta(minutes=30)
    if t < end:
        fulfil.cancel(db, o, "暂时没有服务商能接（服务商停派），已致电居民说明并取消", "王晓", t)


def _credit(i: int) -> str:
    return f"9142010{i % 10}MA4K{(3000 + i * 73) % 10000:04d}X{i % 10}"


def _at(day: str, hour: int = 10) -> datetime:
    """北京时间某天某点 → UTC"""
    y, m, d = map(int, day.split("-"))
    return cn_at(y, m, d, hour)


def _onboard_live(db: Session, rnd: random.Random, i: int, row: tuple, now: datetime) -> list:
    """已上线服务商的入驻经过：按申请日期往后回放 提交 → 初审 → 资质 → 签约 → 联调 → 验收。
    返回要排进时间线的后续事件（证照到期 / 后来补登记的人员、试运营等），和订单一起按时间回放。"""
    name, short, cat, cs, rating, grade, rate, cap, mode, applied, legal = row
    comms = list(db.scalars(select(Community).order_by(Community.id)))
    t = _at(applied)
    p = onboard.apply(
        db,
        name=name,
        short=short,
        category=cat,
        communities=[comms[k - 1].id for k in cs],
        legal=legal,
        phone=f"1{['38', '39', '58', '86', '77', '35'][i % 6]}{rnd.randint(1000, 9999)}{1200 + i * 37:04d}"[:11],
        credit_code=_credit(i),
        staff=rnd.randint(6, 40),
        channel="门户自助",
        actor=SIM,
        at=t,
    )
    p.rating, p.contact = rating, rnd.choice(SURNAMES) + "经理"
    day0 = cn_date(now)
    # 后面要演示到期 / 停派的那几份证照，按真实有效期先传
    special = CERTS.get(p.code, {})
    for kind, (left, holder) in special.get("upload", {}).items():
        onboard.upload(
            db,
            p,
            kind,
            holder=holder,
            no=onboard._fake_no(p, kind + holder),
            expire_on=day0 + timedelta(days=left),
            at=t,
        )
    onboard.simulate_materials(db, p, t)
    hand = rnd.choice(["李运营", "王晓", "赵敏"])
    onboard.advance(db, p, "", hand, t + timedelta(days=1))
    onboard.advance(db, p, "主体信息完整，经营范围与品类一致", hand, t + timedelta(days=2))
    onboard.advance(db, p, "", hand, t + timedelta(days=4))
    onboard.sign(db, p, rate, cap, mode, "陈静", t + timedelta(days=6))
    onboard.start_sandbox(db, p, hand, t + timedelta(days=7))
    onboard.run_cases(db, p, rules.ACCESS_CASES[mode], t + timedelta(days=9))
    events = []
    first = p.communities[0]
    if name == TRIAL_PROVIDER:
        at = now - timedelta(days=TRIAL_AGO)
        events.append((at, lambda: onboard.accept_access(db, p, True, first, "", "陈静", at)))
    else:
        onboard.accept_access(db, p, True, first, "", "陈静", t + timedelta(days=10))
        # 试运营在演示数据起点之前就转正了，那段订单没有回放，这里直接记转正
        p.stage, p.live_at = "live", t + timedelta(days=24)
        onboard.plog(db, p, "陈静", "试运营达标，正式上线", "（演示数据起点前转正，试运营期订单未回放）", p.live_at)
    p.grade = grade
    # 上线后又登记的从业人员证照
    for left, kind, holder, result, note, ago in special.get("later", []):
        at = now - timedelta(days=ago)
        exp = day0 + timedelta(days=left)
        events.append(
            (
                at,
                lambda at=at, kind=kind, holder=holder, exp=exp, result=result, note=note: onboard.upload(
                    db,
                    p,
                    kind,
                    holder=holder,
                    no=onboard._fake_no(p, kind + holder),
                    expire_on=exp,
                    at=at,
                    result=result,
                    note=note,
                ),
            )
        )
    return events


SIM = onboard.SIM
# 要演示的证照情况（有效期按「今天」往前后推几天）
CERTS = {
    # 安家：一名保洁员健康证 8 天前过期 → 停岗、在手上限 -1；另一名 18 天后到期 → 已发 30 天提醒
    "p1": {"later": [(-8, "健康证", "罗小梅", None, "", 60), (18, "健康证", "何桂兰", None, "", 50)]},
    # 速修：新登记的维修工电工证接口查不到 → 不通过、停岗
    "p2": {"later": [(900, "低压电工作业证", "彭磊", "fail", "证书编号在应急管理部查询系统里查不到", 5)]},
    # 颐养：护理员证识别不清 → 待人工复核
    "p3": {"later": [(1200, "养老护理员证", "陈秀兰", "manual", "照片反光，识别置信度低", 2)]},
    # 社卫：执业许可证 21 天后到期
    "p4": {"upload": {"医疗机构执业许可证": (21, "")}},
    # 鲜邻：食品经营许可证 20 天后到期
    "p5": {"upload": {"食品经营许可证": (20, "")}},
    # 江城：作业证识别不清
    "p6": {"later": [(700, "有限空间作业证", "吴强", "manual", "证件边角缺损，编号看不清", 1)]},
    # 邻里快送：营业执照 3 天前到期未换证 → 整个服务商停派
    "p8": {"upload": {"营业执照": (-3, "")}},
    # 洁到家：一名保洁员健康证 5 天后到期 → 已发 7 天提醒
    "p10": {"later": [(5, "健康证", "刘芳", None, "", 40)]},
}


def _applicants(db: Session, rnd: random.Random, now: datetime) -> None:
    """还在入驻流程里的申请，各停在一个环节"""
    comms = list(db.scalars(select(Community).order_by(Community.id)))
    day0 = cn_date(now)
    for i, (name, short, cat, cs, ago, stage, rejected, channel, legal, staff) in enumerate(APPLICANTS, start=20):
        t = cn_day_start(day0 - timedelta(days=ago)) + timedelta(hours=rnd.randint(1, 9))
        hand = rnd.choice(["李运营", "王晓", "赵敏"])
        p = onboard.apply(
            db,
            name=name,
            short=short,
            category=cat,
            communities=[comms[k - 1].id for k in cs],
            legal=legal,
            phone=f"13{rnd.randint(100000000, 999999999)}",
            credit_code=_credit(i),
            staff=staff,
            channel=channel,
            actor=hand if channel == "运营代录" else SIM,
            at=t,
        )
        if name == "楚韵家庭康复护理站":
            # 执业许可证早就过期，接口核验直接不通过
            onboard.upload(db, p, "医疗机构执业许可证", no="PDY42010599", expire_on=day0 - timedelta(days=133), at=t)
        if name == "琴台老年助餐点":
            onboard.upload(
                db,
                p,
                "食品经营许可证",
                no="JY14201050029",
                expire_on=day0 + timedelta(days=700),
                at=t,
                result="manual",
                note="许可证照片模糊，经营项目一栏看不清",
            )
        if name == "晴川社区理发室":
            # 运营电话代录，服务商还只传了营业执照
            onboard.upload(
                db,
                p,
                "营业执照",
                no=onboard._fake_no(p, "营业执照"),
                expire_on=day0 + timedelta(days=3000),
                at=t + timedelta(hours=3),
            )
            continue
        onboard.simulate_materials(db, p, t + timedelta(hours=1))
        # 受理 → 初审通过 → 资质通过，走到 stage 为止
        steps = min(rules.ONBOARD_ORDER.index(stage), 3)
        for k in range(1, steps + 1):
            onboard.advance(
                db, p, "主体信息完整，经营范围与品类一致" if k == 2 else "", hand, t + timedelta(days=k, hours=2)
            )
        k = steps + 1
        if stage == "config":
            onboard.sign(db, p, 0.85, 4, "manual", "陈静", t + timedelta(days=k, hours=3))
            onboard.start_sandbox(db, p, hand, t + timedelta(days=k + 1))
            onboard.run_cases(db, p, 2, t + timedelta(days=k + 2))
        if rejected:
            reason = {
                "楚韵家庭康复护理站": "医疗机构执业许可证已过期，请换发新证后重新提交",
                "汉阳好帮手搬家公司": "营业执照经营范围不含搬家运输，主体与申请品类不符",
            }[name]
            onboard.reject(db, p, reason, hand, t + timedelta(days=k, hours=4))


def seed_biz_if_empty(db: Session) -> None:
    if db.scalar(select(Provider.id).limit(1)):
        return
    rnd = random.Random(11)  # 居民下单、服务商表现
    who = random.Random(13)  # 哪个居民下的单（和上面分开，加居民账户不改变订单和服务商表现）
    rob = random.Random(5)  # 入驻资料（和订单分开，改入驻数据不影响订单回放）
    now = utcnow()
    seed_prices(db)  # 下单按当时的单价，价目要先建
    comms = list(db.scalars(select(Community).order_by(Community.id)))
    active = [c for c in comms if c.active]
    timeline = []
    for i, row in enumerate(PROVIDERS):
        timeline += _onboard_live(db, rob, i, row, now)
    db.flush()
    provs = list(db.scalars(select(Provider)))

    def covered(cat: str) -> list[Community]:
        """此刻有入驻服务商覆盖的小区（居民端只在这些小区展示这个品类）"""
        return [
            c
            for c in active
            if any(qualify.onboarded(p) and c.id in qualify.coverage(p) for p in provs if p.category == cat)
        ]

    # 1) 上个月 1 日起到昨天：每天按 DAILY 下单，整单回放到现在；入驻 / 证照事件按时间穿插
    last = money_last_period(now)
    start, _ = period_range(last)
    # 居民与推广渠道：开通以来的注册使用、起点前的会员；运营在演示窗口里的动作排进时间线
    seed_growth.codes(db)
    seed_growth.history(db, cn_date(start), now)
    timeline += seed_growth.ops(db, cn_date(start), now)
    timeline.sort(key=lambda e: e[0])
    day = start
    while day < now - timedelta(days=1):
        while timeline and timeline[0][0] < day:
            timeline.pop(0)[1]()
        seed_growth.day_start(db, cn_date(day))
        todays = []
        for service, lam in DAILY.items():
            for _ in range(_poisson(rnd, lam)):
                todays.append((day + timedelta(minutes=8 * 60 + rnd.randint(0, 13 * 60)), service))  # 北京时间 8～21 点
        for t, service in sorted(todays):
            while timeline and timeline[0][0] <= t:
                timeline.pop(0)[1]()
            cs = covered(rules.SERVICES[service][0])
            if not cs:
                continue
            c = rnd.choice(cs)
            mode = rnd.choices(["auto", "grab", "assign"], [0.8, 0.12, 0.08])[0]
            r = seed_growth.pick_resident(db, who, c.id, t)
            appoint = rnd.choice([60, 90, 120, 180, 240])
            o = fulfil.create_order(db, c.id, service, r.name, r.house, mode, t, appoint, resident_id=r.id)
            _play(db, rnd, o, now)
        day += timedelta(days=1)
    for _, fn in timeline:
        fn()
    db.flush()

    # 2) 今天的在途单：停在各个环节，有的已经超时
    live = [
        # (服务, 小区序号, 多少分钟前下单, 约多久后上门, 走到哪一步)
        ("日常保洁 3 小时", 0, 4, 120, "dispatched"),
        ("空调清洗", 1, 9, 90, "dispatched"),
        ("助浴上门", 2, 70, 30, "accepted"),
        ("厨房下水道疏通", 3, 95, 40, "accepted"),  # 约的时间过了还没上门 → 超时
        ("空调不制冷检修", 0, 130, 60, "accepted"),  # 超时
        ("深度保洁", 3, 300, 60, "serving"),
        ("康复护理", 0, 200, 30, "serving"),  # 服务超时
        ("马桶疏通", 4, 160, 45, "finished"),
        ("临时托管 4 小时", 1, 400, 30, "checked"),
        ("代买药品", 2, 6, 60, "manual"),  # 跑腿服务商营业执照过期停派 → 没人可派
        ("生鲜到家", 0, 3, 60, "grab"),
        ("上门测血压血糖", 1, 25, 90, "accepted"),
        ("日常保洁 3 小时", 2, 40, 180, "accepted"),
    ]
    for service, ci, ago, appoint, stop in live:
        t0 = now - timedelta(minutes=ago)
        r = seed_growth.pick_resident(db, who, active[ci].id, t0)
        mode = "grab" if stop == "grab" else "auto"
        o = fulfil.create_order(db, active[ci].id, service, r.name, r.house, mode, t0, appoint, resident_id=r.id)
        if stop == "manual":
            continue
        if stop in ("dispatched", "grab"):
            continue
        t = t0 + timedelta(minutes=3)
        fulfil.accept(db, o, t)
        if stop == "accepted":
            continue
        t = max(o.appointment_at, t) + timedelta(minutes=2)
        fulfil.arrive(db, o, t)
        if stop == "serving":
            continue
        fulfil.finish(db, o, t + timedelta(minutes=rules.SERVICES[service][2] * 0.9))
        if stop == "finished":
            continue
        fulfil.check(db, o, True, "", o.finished_at + timedelta(minutes=8))
    db.flush()

    # 3) 投诉：上个月的大多判完责；本月的留几条待判
    judge_at = lambda c: c.created_at + timedelta(hours=rnd.randint(4, 30))  # noqa: E731
    for c in db.scalars(select(Complaint).order_by(Complaint.id)):
        t = judge_at(c)
        if t > now - timedelta(hours=6) or rnd.random() < 0.15:
            continue
        if c.source == "bad_rating" or rnd.random() < 0.7:
            comp = round(min(c.order.amount, rnd.choice([30, 50, 80, 100])), 0)
            fulfil.judge(db, c, "provider", comp, "核实属实：迟到 / 质量问题，按规则赔付居民", "李运营", t)
            if t + timedelta(hours=36) < now and rnd.random() < 0.8:
                fulfil.close_complaint(db, c, "服务商已整改：当事师傅停岗培训 1 天", "李运营", t + timedelta(hours=36))
        else:
            fulfil.judge(db, c, "resident", 0, "居民临时改约，服务商无责", "王晓", t)
    db.flush()
    # 客服工单：差评 / 超时 / 来电投诉的已由系统补登，接着回放客服联系、回访；再登记各类投诉
    seed_care(db, now)
    seed_growth.revisits(db, now)
    # 智能体生态（开发者、上架、分成规则、模拟调用量），再是计费客户和每月额度（上个月 1 日出账）
    seed_eco(db, now)
    seed_quota(db, now)
    seed_growth.eval_runs(db, now)

    # 4) 上月 SLA：出分 → 大多确认；被扣罚的里分最低的那家确认后提申诉
    t = start + timedelta(days=31 + 1, hours=1)  # 下月 2 日
    t = min(t, now - timedelta(hours=30))
    fulfil.compute_sla(db, last, t)
    results = list(db.scalars(select(SlaResult).where(SlaResult.period == last)))
    for r in results:
        if r.provider.code == "p4":
            continue  # 留一条待确认
        fulfil.confirm_sla(db, r, "陈静", t + timedelta(hours=2))
    worst = min((r for r in results if r.penalty and r.status == "confirmed"), key=lambda r: r.score, default=None)
    if worst:
        note = f"{int(last[5:])} 月有几单是居民临时改约导致的迟到，不该算我们"
        fulfil.appeal_sla(db, worst, note, t + timedelta(hours=20))
    db.flush()

    # 5) 上月分润：按规则算 → 各张单走到不同环节
    t = t + timedelta(hours=3)
    money.generate_bills(db, last, "系统", t)
    db.flush()
    _imported_bills(db, last, t)
    bills = {
        b.party: b
        for b in db.scalars(select(ProfitBill).where(ProfitBill.period == last, ProfitBill.kind != "channel"))
    }

    def step(b: ProfitBill, upto: str, h: float) -> None:
        at = t + timedelta(hours=h)
        order = ["confirm", "settling", "recon", "approve", "pay", "done"]
        if b.status == "calc" and b.amount > 0:
            money.send_bill(db, b, "李运营", at)
        if upto == "confirm" or b.status != "confirm":
            return
        if upto == "dispute":
            money.partner_dispute(db, b, "订单数和我们系统对不上，差 2 单，请核对", at + timedelta(hours=5))
            return
        s = money.partner_confirm(db, b, at + timedelta(hours=6))
        _settle(db, s, order.index(upto), at + timedelta(hours=8))

    plan = {
        "汉阳安家家政服务有限公司": "done",
        "晴川颐养居家养老服务中心": "pay",
        "四新街道社区卫生服务中心": "approve",
        "鲜邻生鲜便利店（澍园店）": "recon",
        "武汉速修到家维修服务部": "confirm",
        "江城洁净管道疏通工作室": "dispute",
        "小橙子托育中心": "settling",
        "汉阳家电医生维修中心": "confirm",
        "澍园小区物业": "done",
        "江景苑物业": "approve",
        "梧桐里物业": "confirm",
        "武汉知行智能科技有限公司": "done",
        "楚天数智信息技术有限公司": "confirm",
        "江夏云帆软件工作室": "settling",
        "楚安智能设备有限公司": "pay",
    }
    for i, (party, upto) in enumerate(plan.items()):
        if party in bills:
            step(bills[party], upto, i * 0.5)
    _receivables(db, last, t)
    _applicants(db, rob, now)
    onboard.tick(db, now)
    seed_growth.finish(db, now)
    db.commit()


def money_last_period(now: datetime) -> str:
    y, m = map(int, current_period(now).split("-"))
    return f"{y - (m == 1)}-{(m - 2) % 12 + 1:02d}"


def _settle(db: Session, s: Settlement, upto: int, at: datetime) -> None:
    """结算单往前走：1 待对账 2 对账中 3 待审批 4 待付款 5 已完成"""
    if upto <= 1:
        return
    money.start_recon(db, s, "王会计", at)
    if upto == 2:
        return
    money.reconcile(db, s, "王会计", at + timedelta(minutes=20))
    if upto == 3:
        return
    money.approve(db, s, True, "", "陈静", "admin", at + timedelta(hours=4))
    if upto == 4:
        return
    money.pay(db, s, s.system_amount, f"HB{s.id:06d}", "陈静", at + timedelta(hours=20))
    money.invoice(db, s, f"4200{s.id:08d}", "王会计", at + timedelta(hours=40))


def _imported_bills(db: Session, period: str, at: datetime) -> None:
    """资产方的分润来自设备模块（还没接后端），这里按导入处理。"""
    rows = [
        ("asset", "楚安智能设备有限公司", "设备服务费 · 资产方得 40%", 800, 24000, 0.4),
    ]
    for kind, party, rule, orders, gross, rate in rows:
        b = ProfitBill(
            no=money._bill_no(db, period),
            period=period,
            kind=kind,
            party=party,
            source="import",
            rule=rule,
            orders=orders,
            gross=gross,
            rate=rate,
            computed_at=at,
        )
        b.lines.append(ProfitLine(kind="share", amount=round(gross * rate, 2), note=f"{orders} 笔，来源模块导入"))
        money._total(b)
        db.add(b)
        db.flush()
        fulfil.log(db, "bill", b.id, "系统", "从来源模块导入", f"{rule}；应分 ¥{b.amount:g}", at)


def _receivables(db: Session, period: str, at: datetime) -> None:
    """应收：数据产品、闲时出租（演示导入）。套餐与 Token 的应收由月底出账生成（pricing）。"""
    rows = [
        ("汉阳区民政局", "数据产品 · 居家养老需求热力", 48000, 48000, None, 1, ""),
        ("武汉某高校计算机学院", "闲时出租 · GPU 卡时", 23520, 23520, 23520, 2, ""),
    ]
    for party, source, system, party_amt, channel, upto, note in rows:
        s = Settlement(
            no=money._settle_no(db, period),
            period=period,
            direction="in",
            party=party,
            source=f"{source}（演示导入）",
            system_amount=system,
            party_amount=party_amt,
            channel_amount=channel,
            diff_note=note,
            created_at=at,
        )
        db.add(s)
        db.flush()
        fulfil.log(db, "settle", s.id, "系统", "生成结算单", source, at)
        if upto >= 2:
            money.start_recon(db, s, "王会计", at + timedelta(hours=10))
        # 对账一致才往下走；对不上的停在「有差异」
        matched = upto >= 3 and money.reconcile(db, s, "王会计", at + timedelta(hours=11))
        if matched and upto >= 4:
            money.approve(db, s, True, "", "陈静", "admin", at + timedelta(hours=14))
        if matched and upto >= 5:
            money.pay(db, s, s.system_amount, f"SK{s.id:06d}", "王会计", at + timedelta(hours=30))
            money.invoice(db, s, f"4200{s.id:08d}", "王会计", at + timedelta(hours=40))
