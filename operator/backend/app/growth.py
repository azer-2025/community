"""居民账户、推广渠道与用户增长。

居民扫渠道码注册（只认第一次扫的码）→ 实名 → 绑定房屋 → 首次使用 → 首次下单 → 付费会员，每一环都记真实时间。
扫码、注册、实名、打开 App 这些发生在微信 / 居民端，这里按天模拟（simulate）；下单、会员、活动报名走真流程。
居民端（中台）的真实居民第一次来时开户（link_hub），按中台编号认人，不参与模拟（D-212）。
渠道拉新奖励的口径：注册后 7 天内实名、不是可疑注册、30 天内完成首单（验收评价完，不含取消），每人只算一次，
记在首单完成那个月；物业的进物业分润单，服务商 / 网格站的出推广渠道分润单，平台自有渠道不发。
"""

import math
import random
import zlib
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import qualify, rules
from .fulfil import FlowError, log, period_range
from .models import ChannelCode, ChannelDay, Community, Membership, Provider, Resident
from .services import get_setting, set_setting
from .timeutil import cn_date, cn_day_start

EPOCH = date(2026, 1, 1)
GRID_PAYEE = "四新街道网格站"
SURNAMES = "王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗高梁郑谢宋唐许韩冯邓曹彭曾肖田董袁潘蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤"
GIVEN = "伟芳娜敏静丽强磊军洋勇艳杰娟涛明超秀霞平刚桂英华玉兰红建国志文斌辉春梅鑫宇浩然欣怡子轩雨萱佳琪晨阳思远婷"


def dnum(d: date) -> int:
    return (d - EPOCH).days


def dday(n: int) -> date:
    return EPOCH + timedelta(days=n)


def touch(r: Resident, d: date) -> None:
    """记一次打开（同一天只记一次）"""
    n = dnum(d)
    if not r.active or r.active[-1] < n:
        r.active = [*r.active, n]
        r.last_active = d
    elif n not in r.active:
        r.active = sorted({*r.active, n})


def active_between(r: Resident, start: date, end: date) -> bool:
    """[start, end] 之间打开过"""
    a, b = dnum(start), dnum(end)
    return any(a <= n <= b for n in r.active)


def age(r: Resident, on: date) -> int | None:
    """不知道年龄（居民端的居民不在老人档案里）返回 None"""
    return None if r.birth_year is None else on.year - r.birth_year


def mask_phone(rnd: random.Random) -> str:
    return f"1{rnd.choice('3578')}{rnd.randint(0, 9)}****{rnd.randint(0, 9999):04d}"


# ---------------- 渠道码 ----------------


def _payee(db: Session, kind: str, c: Community, provider_id: int | None) -> tuple[str, str, int | None]:
    pk = rules.CHANNEL_KIND_PAYEE[kind]
    if pk == "property":
        return pk, f"{c.name}物业", None
    if pk == "grid":
        return pk, GRID_PAYEE, None
    if pk == "provider":
        p = db.get(Provider, provider_id) if provider_id else None
        if not p:
            raise FlowError("合作商户扫码要选是哪家服务商")
        if not qualify.onboarded(p) or c.id not in qualify.coverage(p):
            raise FlowError(f"{p.short}没有在{c.name}接单，不能在这个小区放码")
        return pk, p.name, p.id
    return pk, "", None


def create_code(
    db: Session,
    kind: str,
    community_id: int,
    owner: str,
    cost: float,
    note: str,
    actor: str,
    at: datetime,
    provider_id: int | None = None,
) -> ChannelCode:
    if kind not in rules.CHANNEL_KINDS:
        raise FlowError("没有这种推广方式")
    c = db.get(Community, community_id)
    if not c or not c.active:
        raise FlowError("小区不存在或已停用")
    if not owner.strip():
        raise FlowError("要写负责人")
    if cost < 0:
        raise FlowError("投入不能是负数")
    pk, payee, pid = _payee(db, kind, c, provider_id)
    seq = db.scalar(select(func.count(ChannelCode.id)).where(ChannelCode.community_id == c.id)) + 1
    code = ChannelCode(
        code=f"QD-{kind.upper()[:3]}-{c.id:02d}{seq:02d}",
        kind=kind,
        community_id=c.id,
        owner=owner.strip(),
        payee_kind=pk,
        payee=payee,
        provider_id=pid,
        cost=round(cost, 2),
        note=note.strip(),
        created_at=at,
    )
    db.add(code)
    db.flush()
    log(db, "channel", code.id, actor, "新建渠道码", f"{rules.CHANNEL_KINDS[kind]['name']} · {c.name}", at)
    return code


def pause(db: Session, code: ChannelCode, reason: str, actor: str, at: datetime) -> None:
    if code.status != "on":
        raise FlowError("这张码已经停用了")
    if not reason.strip():
        raise FlowError("停用要写原因")
    code.status, code.paused_at = "paused", at
    log(db, "channel", code.id, actor, "停用", f"{reason.strip()}；停用后扫码只能看介绍，不能注册", at)


def resume(db: Session, code: ChannelCode, actor: str, at: datetime) -> None:
    if code.status != "paused":
        raise FlowError("这张码在投放中")
    code.status, code.paused_at = "on", None
    log(db, "channel", code.id, actor, "重新启用", "", at)


def add_cost(db: Session, code: ChannelCode, amount: float, note: str, actor: str, at: datetime) -> None:
    if amount <= 0:
        raise FlowError("投入金额要大于 0")
    if not note.strip():
        raise FlowError("写一下花在哪了")
    code.cost = round(code.cost + amount, 2)
    log(db, "channel", code.id, actor, f"记投入 ¥{amount:g}", note.strip(), at)


# ---------------- 居民端的真实居民（D-212） ----------------

# 模拟只动演示数据里的居民；居民端的真实居民打开、领券、下单都是本人在居民端做的
SIMULATED = Resident.hub_id.is_(None)


def link_hub(
    db: Session,
    c: Community,
    hub_id: int,
    name: str,
    phone: str,
    house: str,
    birth_year: int | None,
    at: datetime,
) -> Resident:
    """居民端的居民来了（打开生活助手、下单）：第一次来开居民账户，之后按中台编号认人，称呼、手机号（中台已打码）、房屋、年龄
    按中台的更新；记一次打开。
    居民身份以中台为准（D-115）：中台的居民是物业台账登记、手机号登录、绑定了房屋的，开户即记实名、绑房。"""
    r = db.scalar(select(Resident).where(Resident.hub_id == hub_id))
    if not r:
        seq = (db.scalar(select(func.max(Resident.id))) or 0) + 1
        r = Resident(
            no=f"JM{seq:06d}",
            hub_id=hub_id,
            device=f"hub-{hub_id}",
            registered_at=at,
            verified_at=at,
            bound_at=at,
            active=[],
        )
        db.add(r)
    r.name, r.phone, r.house, r.birth_year = name[:20], phone, house[:40], birth_year
    r.community_id = c.id
    touch(r, cn_date(at))
    db.flush()
    return r


# ---------------- 居民各环节 ----------------


def register(
    db: Session,
    community_id: int,
    channel: ChannelCode | None,
    at: datetime,
    rnd: random.Random,
    device: str | None = None,
) -> Resident:
    """居民注册。扫的码停用了不能注册；同一设备一天注册超过上限，这几个账号都标可疑。"""
    if channel and channel.status != "on":
        raise FlowError("这张渠道码已停用")
    if channel and channel.community_id != community_id:
        raise FlowError("渠道码不是这个小区的")
    seq = (db.scalar(select(func.max(Resident.id))) or 0) + 1
    old = rnd.random() < (0.32 if community_id == 5 else 0.18)  # 老街老人多
    r = Resident(
        no=f"JM{seq:06d}",
        name=rnd.choice(SURNAMES) + "".join(rnd.choice(GIVEN) for _ in range(rnd.choice([1, 2]))),
        phone=mask_phone(rnd),
        community_id=community_id,
        house=f"{rnd.randint(1, 18)} 栋 {rnd.randint(1, 4)} 单元 {rnd.randint(1, 18)}{rnd.randint(1, 4):02d}",
        birth_year=at.year - (rnd.randint(75, 90) if old else rnd.randint(22, 74)),
        device=device or f"D{rnd.randint(0, 16**8):08x}",
        channel_id=channel.id if channel else None,
        stick=rnd.choices([0.62, 0.3, 0.1, 0.03], [0.2, 0.35, 0.3, 0.15])[0],
        registered_at=at,
        active=[dnum(cn_date(at))],
        last_active=cn_date(at),
    )
    db.add(r)
    db.flush()
    day = cn_date(at)
    same = list(
        db.scalars(
            select(Resident).where(
                Resident.device == r.device,
                Resident.registered_at >= cn_day_start(day),
                Resident.registered_at < cn_day_start(day + timedelta(days=1)),
            )
        )
    )
    if len(same) > rules.FRAUD_DEVICE_MAX:
        for x in same:
            x.suspect = f"同一设备当天注册 {len(same)} 个账号"
    return r


def verify(r: Resident, at: datetime) -> None:
    if r.verified_at:
        raise FlowError("已经实名了")
    r.verified_at = at


def bind(r: Resident, at: datetime) -> None:
    if not r.verified_at:
        raise FlowError("先实名才能绑定房屋")
    if r.bound_at:
        raise FlowError("已经绑定了")
    r.bound_at = at


def first_use(r: Resident, at: datetime) -> None:
    if not r.first_use_at:
        r.first_use_at = at


def on_order_closed(db: Session, resident_id: int | None, order_id: int, at: datetime) -> None:
    """服务单验收评价完（计入流水）：记首单"""
    r = db.get(Resident, resident_id) if resident_id else None
    if not r:
        return
    first_use(r, at)
    if not r.first_order_at:
        r.first_order_at, r.first_order_id = at, order_id


def valid_signup(r: Resident) -> bool:
    """有效注册：7 天内实名、不可疑"""
    return (
        not r.suspect
        and r.verified_at is not None
        and r.verified_at - r.registered_at <= timedelta(days=rules.VERIFY_DAYS)
    )


def rewarded(r: Resident) -> bool:
    """这个居民给渠道算一次拉新奖励"""
    return (
        r.channel is not None
        and r.channel.payee_kind != "platform"
        and valid_signup(r)
        and r.first_order_at is not None
        and r.first_order_at - r.registered_at <= timedelta(days=rules.CHANNEL_WINDOW_DAYS)
    )


def stage_of(r: Resident, member: bool) -> str:
    if member:
        return "member"
    for key, t in (
        ("order", r.first_order_at),
        ("use", r.first_use_at),
        ("bind", r.bound_at),
        ("verify", r.verified_at),
    ):
        if t:
            return key
    return "register"


def is_member(db: Session, r: Resident, on: date) -> str | None:
    """今天落在哪段付费会员期里（银发关怀不算付费会员）"""
    m = db.scalar(
        select(Membership)
        .where(Membership.resident_id == r.id, Membership.start_on <= on, Membership.end_on >= on)
        .order_by(Membership.end_on.desc())
        .limit(1)
    )
    return m.level if m else None


# ---------------- 拉新奖励（分润用） ----------------


def rewards(db: Session, period: str) -> dict[tuple[str, str], list[Resident]]:
    """某账期里首单完成、符合奖励口径的居民，按 (收款方类型, 收款方) 分组"""
    start, end = period_range(period)
    out: dict[tuple[str, str], list[Resident]] = {}
    rows = db.scalars(
        select(Resident).where(
            Resident.first_order_at >= start, Resident.first_order_at < end, Resident.channel_id.is_not(None)
        )
    )
    for r in rows:
        if rewarded(r):
            out.setdefault((r.channel.payee_kind, r.channel.payee), []).append(r)
    return out


def channel_residents(db: Session, community_id: int) -> tuple[dict[tuple[str, str], int], int]:
    """小区里有效注册的居民按来源渠道收款方分组（智能体收入里推广渠道那份按这个比例分）"""
    total = 0
    by: dict[tuple[str, str], int] = {}
    for r in db.scalars(select(Resident).where(Resident.community_id == community_id)):
        if not valid_signup(r):
            continue
        total += 1
        if r.channel and r.channel.payee_kind != "platform":
            k = (r.channel.payee_kind, r.channel.payee)
            by[k] = by.get(k, 0) + 1
    return by, total


# ---------------- 统计 ----------------


def code_stats(db: Session, code: ChannelCode, start: date, end: date) -> dict:
    """渠道码在 [start, end]（北京时间）的漏斗；首单、奖励只算这段时间注册的居民"""
    scans = (
        db.scalar(
            select(func.coalesce(func.sum(ChannelDay.scans), 0)).where(
                ChannelDay.code_id == code.id, ChannelDay.day >= start, ChannelDay.day <= end
            )
        )
        or 0
    )
    regs = list(
        db.scalars(
            select(Resident).where(
                Resident.channel_id == code.id,
                Resident.registered_at >= cn_day_start(start),
                Resident.registered_at < cn_day_start(end + timedelta(days=1)),
            )
        )
    )
    valid = [r for r in regs if valid_signup(r)]
    first = [r for r in regs if r.first_order_at]
    paid = [r for r in regs if rewarded(r)]
    reward = len(paid) * rules.CHANNEL_REWARD if code.payee_kind != "platform" else 0
    return {
        "scans": int(scans),
        "signups": len(regs),
        "valid": len(valid),
        "suspect": sum(1 for r in regs if r.suspect),
        "first_orders": len(first),
        "rewarded": len(paid),
        "reward": reward,
    }


def cac(code: ChannelCode, all_time: dict) -> float | None:
    """获客成本 = （累计投入 + 累计拉新奖励）÷ 累计有效注册（投入是累计的，分母也要用累计）"""
    return round((code.cost + all_time["reward"]) / all_time["valid"], 1) if all_time["valid"] else None


# ---------------- 模拟：每天的扫码、注册、各环节、打开 ----------------

KIND_WEIGHT = {"poster": 1.0, "grid": 1.3, "article": 0.6, "group": 0.9, "merchant": 0.5, "event": 0.0}
CONV = {"poster": 0.22, "grid": 0.48, "article": 0.08, "group": 0.3, "merchant": 0.18, "event": 0.55}
GROW = 0.008  # 每户每天的基础注册率（越接近饱和越慢）
CAP = 0.8  # 注册居民数最多到户数的 80%


def simulate(db: Session, start: date, end: date, seed: int = 3, history: bool = False) -> int:
    """模拟 [start, end] 每天：各渠道扫码、居民注册（含偶发刷量）、实名 / 绑房 / 首次使用、打开 App。
    活动现场扫码注册在活动开始时由 market 记（同一个 register）。
    history=True 只用于演示数据起点之前那段：那时的服务单没有回放，首单只记时间（没有单号）。"""
    if end < start:
        return 0
    comms = [c for c in db.scalars(select(Community).order_by(Community.id)) if c.active]
    residents = list(db.scalars(select(Resident).where(SIMULATED)))
    count = {c.id: 0 for c in comms}
    for r in residents:
        count[r.community_id] = count.get(r.community_id, 0) + 1
    members: dict[int, list[Membership]] = {}
    for m in db.scalars(select(Membership)):
        members.setdefault(m.resident_id, []).append(m)
    act: dict[int, list[int]] = {r.id: list(r.active) for r in residents}
    n = 0
    day = start
    while day <= end:
        rnd = random.Random(f"{seed}-{day}")
        base = cn_day_start(day)
        weekend = day.weekday() >= 5
        codes = list(db.scalars(select(ChannelCode).where(ChannelCode.created_at < base + timedelta(days=1))))
        for c in comms:
            if cn_date(c.opened_at) > day:
                continue
            mine = [x for x in codes if x.community_id == c.id and x.status == "on" and x.kind != "event"]
            lam = c.households * GROW * max(0.0, 1 - count[c.id] / (c.households * CAP)) * (1.3 if weekend else 1)
            regs: dict[int | None, int] = {}
            for _ in range(_poisson(rnd, lam)):
                weights = [KIND_WEIGHT[x.kind] for x in mine] + [0.6]
                pick = rnd.choices([*mine, None], weights)[0]
                regs[pick.id if pick else None] = regs.get(pick.id if pick else None, 0) + 1
            for cid, k in regs.items():
                code = db.get(ChannelCode, cid) if cid else None
                for _ in range(k):
                    at = base + timedelta(minutes=rnd.randint(7 * 60, 22 * 60))
                    r = register(db, c.id, code, at, rnd)
                    residents.append(r)
                    act[r.id] = list(r.active)
                    count[c.id] += 1
                    n += 1
            # 刷量：网格员地推偶尔有人拿一台手机连注好几个号（这些号都不实名）
            for x in mine:
                if x.kind == "grid" and rnd.random() < 0.012:
                    dev = f"D{rnd.randint(0, 16**8):08x}"
                    at = base + timedelta(hours=rnd.randint(10, 19))
                    for i in range(rnd.randint(4, 6)):
                        r = register(db, c.id, x, at + timedelta(minutes=i * 3), rnd, device=dev)
                        r.stick = 0
                        residents.append(r)
                        act[r.id] = list(r.active)
                        count[c.id] += 1
                        n += 1
            # 扫码次数：注册数 / 转化率，加上只看不注册的
            for x in [y for y in codes if y.community_id == c.id and y.status == "on"]:
                got = regs.get(x.id, 0)
                scans = round(got / CONV[x.kind] * rnd.uniform(0.8, 1.2)) + _poisson(rnd, 1.5)
                if scans:
                    db.add(ChannelDay(code_id=x.id, day=day, scans=scans))
        # 各环节推进、打开 App
        for r in residents:
            if r.registered_at >= base + timedelta(days=1) or r.stick == 0:
                continue
            t = base + timedelta(minutes=rnd.randint(8 * 60, 21 * 60))
            t = max(t, r.registered_at + timedelta(minutes=5))
            if not r.verified_at:
                fresh = (day - cn_date(r.registered_at)).days <= rules.VERIFY_DAYS + 3
                if fresh and will(r, "verify") and rnd.random() < 0.35:
                    r.verified_at = t
                continue
            if not r.bound_at:
                if will(r, "bind") and rnd.random() < 0.4:
                    r.bound_at = t
                continue
            if not r.first_use_at:
                if will(r, "use") and rnd.random() < 0.3:
                    r.first_use_at = t
                    act[r.id].append(dnum(day))
                continue
            if history and not r.first_order_at and will(r, "order") and rnd.random() < 0.05:
                r.first_order_at = t
            days_in = (day - cn_date(r.registered_at)).days
            p = r.stick * (0.4 + 0.6 * math.exp(-days_in / 30)) * (1.15 if weekend else 1)
            if any(m.start_on <= day <= m.end_on for m in members.get(r.id, [])):
                p = min(0.9, p + 0.25)
            if rnd.random() < p:
                a = act[r.id]
                if not a or a[-1] < dnum(day):
                    a.append(dnum(day))
        day += timedelta(days=1)
    for r in residents:
        a = act.get(r.id)
        if a is not None and a != r.active:
            r.active = sorted(set(a))
            r.last_active = dday(r.active[-1])
    db.flush()
    return n


# 模拟：每个居民最终会走到哪一环（不是每个人都会实名、绑房、用、下单），黏性高的更可能下单
WILL = {"verify": 0.74, "bind": 0.8, "use": 0.86, "elder": 0.5}


def will(r: Resident, step: str) -> bool:
    limit = 0.15 + r.stick if step == "order" else WILL[step]
    return zlib.crc32(f"will-{r.no}-{step}".encode()) / 2**32 < limit


def _poisson(rnd: random.Random, lam: float) -> int:
    if lam <= 0:
        return 0
    k, p, lim = 0, 1.0, math.exp(-lam)
    while True:
        p *= rnd.random()
        if p <= lim:
            return k
        k += 1


def tick(db: Session, now: datetime) -> int:
    """补模拟到昨天（游标存在 Setting）"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, "growth_until")
    if not cur:
        set_setting(db, "growth_until", yesterday.isoformat())
        return 0
    last = date.fromisoformat(cur)
    if last >= yesterday:
        return 0
    n = simulate(db, last + timedelta(days=1), yesterday)
    set_setting(db, "growth_until", yesterday.isoformat())
    return n + 1
