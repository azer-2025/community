"""设备与资产：设备台账、激活绑定、运维监控、资产方投放项目，以及资产方分润里的设备服务费。

- 台账：入库 → 出库（只能投到联调通过的资产方项目：资产方、类型、小区要对得上，不超过计划台数）→ 安装 → 激活
  → 在用（激活后设备首次上报心跳自动转在用）；离线 / 故障告警没恢复前算故障，恢复了回到在用；报废。
- 激活绑定：入户设备由居民扫码申请 → 系统 5 分钟后自动核对（实名、绑房、房屋和安装位置一致；银发陪伴终端还看年龄、
  居住情况、紧急联系人）→ 代办、租户、一户超量的转人工审核 → 激活 → 3 天内回访；可解绑（留在原位 / 回收入库）。
- 运维监控：设备上报离线、低电量、故障、探测报警（按天模拟补到昨天），台账报修、客服投诉转来的也开告警；
  确认 → 派运维单（维修服务商 / 资产方质保）→ 到场 → 恢复 → 关闭。确认、到场、恢复各有时限，超时自动升级给主管（按时限那一刻记），
  升级了的只有主管能关；恢复 24 小时没再报的系统自动关。
- 资产方：签约定分成比例 → 三类接口联调通过才能投放；接口延迟 / 中断按天模拟；中断没补推的，资产方分润单不能发出对账。

设备上报、居民扫码、师傅到场、资产方推送是外部动作，用「模拟」按钮或按天模拟；运营的动作、规则判断、计费是真的。
流转函数都带 at（发生时间），造演示数据时按历史时间回放，走同一套规则。
"""

import calendar
import random
import re
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import growth, qualify, rules
from .fulfil import FlowError, log, period_range
from .models import (
    AssetProject,
    Community,
    Device,
    DeviceAlarm,
    DeviceBinding,
    DeviceState,
    ProfitLine,
    Provider,
    Resident,
    Ticket,
)
from .services import get_setting, set_setting
from .timeutil import CN, cn_date, cn_day_start

SYSTEM = "系统"
SIM_DEVICE = "设备（模拟）"


def owner_name(code: str) -> str:
    return rules.ASSET_OWNERS[code]["name"]


def owner_of(name: str) -> str | None:
    """分润单的对方（资产方全称）→ 代号"""
    return next((k for k, v in rules.ASSET_OWNERS.items() if v["name"] == name), None)


def type_name(t: str) -> str:
    return rules.DEVICE_TYPES[t]["name"]


def _day_no(db: Session, col, prefix: str, at: datetime) -> str:
    day = (at + CN).strftime("%y%m%d")
    n = db.scalar(select(func.count()).where(col.like(f"{prefix}-{day}-%"))) or 0
    return f"{prefix}-{day}-{n + 1:03d}"


def _set(db: Session, d: Device, status: str, at: datetime) -> None:
    d.status = status
    db.add(DeviceState(device_id=d.id, status=status, project_id=d.project_id, at=at))


def _add_years(day: date, years: int) -> date:
    try:
        return day.replace(year=day.year + years)
    except ValueError:  # 2 月 29 日
        return day.replace(year=day.year + years, day=28)


# ======================= 资产方投放项目 =======================


def _need_p(p: AssetProject, *stages: str) -> None:
    if p.stage not in stages:
        raise FlowError(f"项目现在是「{rules.ASSET_STAGES[p.stage]}」，不能这样操作")


def create_project(
    db: Session,
    *,
    owner: str,
    name: str,
    types: list[str],
    communities: list[int],
    planned: int,
    share: float,
    years: int,
    actor: str,
    at: datetime,
) -> AssetProject:
    """签订投放协议：定投哪几类设备、投到哪几个小区、计划台数、资产方分成比例、协议期限"""
    if owner not in rules.ASSET_OWNERS:
        raise FlowError("选一家资产方")
    if not name.strip():
        raise FlowError("写一下项目名称")
    if not types or any(t not in rules.DEVICE_TYPES for t in types):
        raise FlowError("选要投放的设备类型")
    if not communities:
        raise FlowError("选要投放的小区")
    for cid in communities:
        c = db.get(Community, cid)
        if not c or not c.active:
            raise FlowError("只能投到在运营的小区")
    if not 1 <= planned <= 5000:
        raise FlowError("计划投放 1～5000 台")
    lo, hi = rules.ASSET_SHARE_RANGE
    if not lo <= share <= hi:
        raise FlowError(f"资产方分成比例在 {lo * 100:g}%～{hi * 100:g}% 之间")
    if not 1 <= years <= 10:
        raise FlowError("协议期限 1～10 年")
    n = db.scalar(select(func.count(AssetProject.id))) or 0
    start = cn_date(at)
    p = AssetProject(
        no=f"ZC-{n + 1:03d}",
        owner=owner,
        name=name.strip()[:60],
        types=list(dict.fromkeys(types)),
        communities=list(dict.fromkeys(communities)),
        planned=planned,
        share=round(share, 4),
        cycle="按周对账，月结" if owner == "o4" else "自然月对账，次月 10 日前结算",
        term_from=start,
        term_to=_add_years(start, years) - timedelta(days=1),
        signed_at=at,
    )
    db.add(p)
    db.flush()
    log(db, "asset", p.id, actor, "签订投放协议", f"资产方 {share * 100:g}%，计划 {planned} 台，{years} 年", at)
    return p


def start_debug(db: Session, p: AssetProject, actor: str, at: datetime) -> None:
    _need_p(p, "sign")
    p.stage = "debug"
    log(db, "asset", p.id, actor, "开始接口联调", "、".join(rules.ASSET_API_CASES) + "都要跑通", at)


def pass_case(db: Session, p: AssetProject, case: str, at: datetime) -> None:
    """（模拟资产方）推送测试数据，这一类接口联调通过"""
    _need_p(p, "debug")
    if case not in rules.ASSET_API_CASES:
        raise FlowError("没有这类接口")
    if case in p.cases:
        raise FlowError(f"{case}已经联调通过了")
    p.cases = [*p.cases, case]
    log(db, "asset", p.id, f"{owner_name(p.owner)}（模拟）", f"{case}联调通过", "测试数据字段、频率核对一致", at)


def go_live(db: Session, p: AssetProject, actor: str, at: datetime) -> None:
    _need_p(p, "debug")
    left = [c for c in rules.ASSET_API_CASES if c not in p.cases]
    if left:
        raise FlowError(f"还有{'、'.join(left)}没联调通过，不能开始投放")
    p.stage, p.api, p.live_at = "deploy", "ok", at
    log(db, "asset", p.id, actor, "联调通过，开始投放", f"计划 {p.planned} 台，设备出库时选这个项目", at)


def api_change(db: Session, p: AssetProject, api: str, note: str, at: datetime) -> None:
    """（模拟）接口推送状态变了"""
    if p.stage != "deploy" or p.api == api:
        return
    if api == "ok":
        p.api_since = None
    elif not p.api_since:
        p.api_since = at
    p.api = api
    log(db, "asset", p.id, "接口监测", rules.ASSET_API[api], note, at)


def urge_api(db: Session, p: AssetProject, actor: str, at: datetime) -> None:
    if p.api not in ("slow", "down"):
        raise FlowError("接口推送正常，不用催")
    p.urged_at = at
    log(db, "asset", p.id, actor, "催资产方修接口", f"{rules.ASSET_API[p.api]}，要求修好后补推缺失时段数据", at)


def fix_api(db: Session, p: AssetProject, at: datetime) -> None:
    """（模拟资产方）修好接口并补推中断期间的数据"""
    if p.api not in ("slow", "down"):
        raise FlowError("接口推送正常")
    since = p.api_since
    p.api, p.api_since, p.urged_at = "ok", None, None
    note = f"已补推 {since + CN:%m-%d %H:%M} 起的数据" if since else "已补推缺失数据"
    log(db, "asset", p.id, f"{owner_name(p.owner)}（模拟）", "接口恢复", note, at)


def deployed(db: Session, p: AssetProject) -> int:
    """投到这个项目、还没报废的设备台数（含刚出库没装的）"""
    return db.scalar(select(func.count(Device.id)).where(Device.project_id == p.id, Device.status != "scrap")) or 0


def api_gap(db: Session, owner: str, period: str) -> list[AssetProject]:
    """这家资产方接口中断、缺的数据还没补推（中断开始早于账期结束）的项目：这期对不了账"""
    _, end = period_range(period)
    return list(
        db.scalars(
            select(AssetProject).where(
                AssetProject.owner == owner, AssetProject.api == "down", AssetProject.api_since < end
            )
        )
    )


# ======================= 设备台账 =======================


def _need_d(d: Device, *status: str) -> None:
    if d.status not in status:
        raise FlowError(f"设备现在是「{rules.DEVICE_STATUS[d.status]}」，不能这样操作")


def next_sn(db: Session, type_: str) -> int:
    prefix = rules.DEVICE_TYPES[type_]["prefix"]
    nums = [int(m.group(1)) for s in db.scalars(select(Device.sn)) if (m := re.fullmatch(rf"{prefix}-(\d+)", s))]
    return max(nums, default=0) + 1


def stock_in(db: Session, type_: str, owner: str, count: int, sn: str, actor: str, at: datetime) -> list[Device]:
    """入库：一次一批。不填 SN 按「前缀-序号」续号；填了 SN 一次只能入一台，前缀要和类型对上、不能重复"""
    ty = rules.DEVICE_TYPES.get(type_)
    if not ty:
        raise FlowError("选设备类型")
    if owner not in rules.ASSET_OWNERS:
        raise FlowError("选资产方")
    if not 1 <= count <= rules.DEVICE_BATCH_MAX:
        raise FlowError(f"一次入库 1～{rules.DEVICE_BATCH_MAX} 台")
    sn = sn.strip().upper()
    if sn:
        if count != 1:
            raise FlowError("填了 SN 一次只能入一台")
        if not re.fullmatch(rf"{ty['prefix']}-[0-9A-Z]{{2,12}}", sn):
            raise FlowError(f"{ty['name']}的 SN 是 {ty['prefix']}- 开头")
        if db.scalar(select(Device.id).where(Device.sn == sn)):
            raise FlowError(f"SN {sn} 已经在台账里了")
        sns = [sn]
    else:
        start = next_sn(db, type_)
        sns = [f"{ty['prefix']}-{start + i:04d}" for i in range(count)]
    warranty = _add_years(cn_date(at), ty["years"])
    out = []
    for s in sns:
        d = Device(sn=s, type=type_, model=ty["model"], owner=owner, stock_at=at, warranty_to=warranty)
        db.add(d)
        db.flush()
        _set(db, d, "stock", at)
        log(
            db,
            "device",
            d.id,
            actor,
            "入库",
            f"{ty['name']} {ty['model']} · {owner_name(owner)}，质保到 {warranty}",
            at,
        )
        out.append(d)
    return out


def ship(db: Session, d: Device, p: AssetProject, community_id: int, actor: str, at: datetime) -> None:
    """出库：投到资产方的某个项目。项目要联调通过（投放中），资产方、类型、小区对得上，不超过计划台数"""
    _need_d(d, "stock")
    if p.stage != "deploy":
        raise FlowError(f"{p.no} 还在「{rules.ASSET_STAGES[p.stage]}」，接口联调通过后才能投放设备")
    if p.owner != d.owner:
        raise FlowError(f"这台设备是{owner_name(d.owner)}的，不能投到{owner_name(p.owner)}的项目")
    if d.type not in p.types:
        raise FlowError(f"{p.no} 不投{type_name(d.type)}")
    if community_id not in p.communities:
        raise FlowError(f"{p.no} 不投这个小区")
    n = deployed(db, p)
    if n >= p.planned:
        raise FlowError(f"{p.no} 已投放 {n} 台，到计划台数了")
    d.project_id, d.community_id, d.out_at = p.id, community_id, at
    _set(db, d, "out", at)
    c = db.get(Community, community_id)
    log(db, "device", d.id, actor, "出库", f"投到 {p.no} {p.name} · {c.name}", at)


def install(db: Session, d: Device, place: str, household: bool, installer: str, actor: str, at: datetime) -> None:
    """登记安装完成。公共区域设备装好就能激活；入户设备要居民扫码绑定"""
    _need_d(d, "out")
    mount = rules.DEVICE_TYPES[d.type]["mount"]
    if not place.strip():
        raise FlowError("写一下装在哪（入户的写房屋，如 3 栋 2 单元 501）")
    if not installer.strip():
        raise FlowError("写一下谁装的")
    d.household = household if mount == "either" else mount == "household"
    d.place, d.installer, d.installed_at = place.strip()[:60], installer.strip()[:40], at
    _set(db, d, "install", at)
    where = "入户，等居民扫码绑定" if d.household else "公共区域"
    log(db, "device", d.id, actor, "安装完成", f"{d.place}（{where}）· {d.installer}", at)


def activate(db: Session, d: Device, actor: str, at: datetime) -> None:
    """公共区域设备：运营直接激活"""
    _need_d(d, "install")
    if d.household:
        raise FlowError("入户设备要居民扫码绑定、核对通过后才激活，去「激活绑定」")
    _activate_device(db, d, actor, "激活", "公共区域设备", at)


def _activate_device(db: Session, d: Device, actor: str, action: str, note: str, at: datetime) -> None:
    d.activated_at = at
    _set(db, d, "active", at)
    log(db, "device", d.id, actor, action, f"{note}；等设备首次上报心跳（约 {rules.DEVICE_HEARTBEAT_MIN} 分钟）", at)


def heartbeat(db: Session, d: Device, at: datetime) -> None:
    """（模拟设备）激活后首次上报心跳 → 在用"""
    _need_d(d, "active")
    d.used_at = at
    _set(db, d, "use", at)
    log(db, "device", d.id, SIM_DEVICE, "首次上报心跳，投入使用", "", at)


def report_fault(db: Session, d: Device, note: str, actor: str, at: datetime) -> DeviceAlarm:
    """台账里报修（巡检发现坏了）：开一条故障告警，转运维监控"""
    if not note.strip():
        raise FlowError("写一下哪里坏了")
    return open_alarm(db, d, "fault", at, source="manual", detail=note.strip(), actor=actor)


def scrap(db: Session, d: Device, reason: str, actor: str, at: datetime) -> None:
    """报废：没关的告警一起关掉，在用的绑定解除；之后不再计服务费"""
    _need_d(d, *rules.DEVICE_SCRAPPABLE)
    if not reason.strip():
        raise FlowError("写报废原因")
    for a in open_alarms(db, d):
        a.status, a.closed_at, a.close_kind, a.close_note = "close", at, "scrap", "设备报废"
        log(db, "alarm", a.id, actor, "设备报废，关闭告警", reason, at)
    b = current_binding(db, d)
    if b and b.status in ("active", "visit"):
        b.status, b.ended_at, b.end_reason = "unbound", at, f"设备报废：{reason}"
        log(db, "binding", b.id, actor, "设备报废，自动解绑", reason, at)
    elif b:
        b.status = "rejected"
        b.review_note = "设备已报废"
        log(db, "binding", b.id, SYSTEM, "设备报废，申请作废", reason, at)
    d.scrapped_at = at
    _set(db, d, "scrap", at)
    log(db, "device", d.id, actor, "报废", reason.strip(), at)


def false_hint(db: Session, d: Device, at: datetime) -> str:
    """同一台设备 7 天内误报到 3 次：提示检查安装位置（现算）"""
    times, days = rules.ALARM_FALSE_REPEAT
    n = db.scalar(
        select(func.count(DeviceAlarm.id)).where(
            DeviceAlarm.device_id == d.id,
            DeviceAlarm.close_kind == "false",
            DeviceAlarm.at >= at - timedelta(days=days),
        )
    )
    return f"{days} 天内误报 {n} 次，检查安装位置" if n >= times else ""


# ======================= 激活绑定 =======================

BINDING_OPEN = ("apply", "review", "active", "visit")


def current_binding(db: Session, d: Device) -> DeviceBinding | None:
    return db.scalar(
        select(DeviceBinding)
        .where(DeviceBinding.device_id == d.id, DeviceBinding.status.in_(BINDING_OPEN))
        .order_by(DeviceBinding.id.desc())
    )


def _need_b(b: DeviceBinding, *status: str) -> None:
    if b.status not in status:
        raise FlowError(f"申请现在是「{rules.BINDING_STATUS[b.status]}」，不能这样操作")


def apply_binding(
    db: Session,
    d: Device,
    r: Resident,
    relation: str,
    applicant: str,
    at: datetime,
    *,
    living: str = "",
    contact: str = "",
) -> DeviceBinding:
    """居民（或子女、网格员代办）扫设备上的码申请绑定。表单项在这里拦，核对在 5 分钟后系统做"""
    if not d.household:
        raise FlowError("公共区域设备不绑居民，在台账里直接激活")
    _need_d(d, "install")
    if current_binding(db, d):
        raise FlowError("这台设备已经有绑定申请在处理或已绑定")
    if relation not in rules.BINDING_RELATIONS:
        raise FlowError("选申请人和居民的关系")
    if d.type == "elder":
        if living not in rules.LIVING:
            raise FlowError("银发陪伴终端要填老人的居住情况")
        if not re.fullmatch(r"1\d{10}", contact.strip()):
            raise FlowError("银发陪伴终端要留紧急联系人手机号（11 位）")
    b = DeviceBinding(
        no=_day_no(db, DeviceBinding.no, "JH", at),
        device_id=d.id,
        resident_id=r.id,
        house=r.house,
        relation=relation,
        applicant=(applicant.strip() or rules.BINDING_RELATIONS[relation])[:40],
        living=living if d.type == "elder" else "",
        contact=contact.strip() if d.type == "elder" else "",
        created_at=at,
    )
    db.add(b)
    db.flush()
    log(db, "binding", b.id, b.applicant, "扫码提交绑定申请", f"{type_name(d.type)} {d.sn} → {r.name}", at)
    return b


def _same_house(db: Session, b: DeviceBinding, d: Device) -> int:
    """这户已经绑了几台同类设备（不含这一台）"""
    rows = db.scalars(
        select(DeviceBinding).where(
            DeviceBinding.status.in_(("active", "visit")),
            DeviceBinding.house == b.house,
            DeviceBinding.id != b.id,
        )
    )
    return sum(1 for x in rows if x.device.type == d.type and x.device.community_id == d.community_id)


def check(db: Session, b: DeviceBinding, at: datetime) -> str:
    """系统核对。硬条件不满足直接驳回；代办、租户、一户超量、年龄待核实的转人工审核；都没有直接激活。返回走到的状态"""
    _need_b(b, "apply")
    d, r = b.device, b.resident
    bad = []
    if not r.verified_at or r.verified_at > at:
        bad.append("居民还没在居民端实名")
    if not r.bound_at or r.bound_at > at:
        bad.append("居民还没绑定房屋")
    elif r.community_id != d.community_id or r.house != d.place:
        c = db.get(Community, r.community_id)
        bad.append(f"居民绑定的房屋（{c.name} {r.house}）和设备安装位置（{d.place}）对不上")
    if d.status != "install":
        bad.append(f"设备是「{rules.DEVICE_STATUS[d.status]}」，不是待激活")
    reasons = []
    if d.type == "elder":
        age = growth.age(r, cn_date(at))
        if age is None:
            reasons.append("老人年龄待核实")
        elif age < rules.ELDER_TERMINAL_AGE:
            bad.append(f"银发陪伴终端只给 {rules.ELDER_TERMINAL_AGE} 岁及以上老人（{r.name} {age} 岁）")
        if b.living not in rules.ELDER_TERMINAL_LIVING:
            bad.append(f"{rules.LIVING.get(b.living, '居住情况不明')}的不在投放范围（只给独居 / 空巢老人）")
    if b.relation in rules.BINDING_PROXY:
        reasons.append(f"{rules.BINDING_RELATIONS[b.relation]}，要联系本人确认")
    if b.relation == "tenant":
        reasons.append("租户绑定需业主同意")
    limit = rules.HOUSEHOLD_LIMIT.get(d.type)
    n = _same_house(db, b, d) + 1
    if limit and n > limit:
        reasons.append(f"一户第 {n} 台{type_name(d.type)}")
    b.checked_at = at
    if bad:
        b.status, b.check_note = "rejected", "；".join(bad)[:200]
        log(db, "binding", b.id, SYSTEM, "核对不通过，驳回", b.check_note, at)
        return b.status
    b.check_note = "实名、房屋、设备 SN 一致"
    if reasons:
        b.status, b.reasons = "review", reasons
        log(db, "binding", b.id, SYSTEM, "核对通过，转人工审核", "；".join(reasons), at)
        return b.status
    log(db, "binding", b.id, SYSTEM, "核对通过", b.check_note, at)
    _activate_binding(db, b, SYSTEM, at)
    return b.status


def _activate_binding(db: Session, b: DeviceBinding, actor: str, at: datetime) -> None:
    b.status, b.activated_at = "active", at
    b.visit_due = at + timedelta(days=rules.BINDING_VISIT_DAYS)
    log(db, "binding", b.id, actor, "激活", f"{rules.BINDING_VISIT_DAYS} 天内电话回访", at)
    _activate_device(db, b.device, actor, "绑定激活", f"{b.no} · {b.resident.name} {b.house}", at)


def approve(db: Session, b: DeviceBinding, note: str, actor: str, at: datetime) -> None:
    _need_b(b, "review")
    if not note.strip():
        raise FlowError("写一下怎么核实的（如：已电话联系老人本人确认）")
    if b.device.status != "install":
        raise FlowError(f"设备现在是「{rules.DEVICE_STATUS[b.device.status]}」，不能激活")
    b.reviewer, b.review_note = actor, note.strip()[:200]
    log(db, "binding", b.id, actor, "审核通过", note.strip(), at)
    _activate_binding(db, b, actor, at)


def reject(db: Session, b: DeviceBinding, reason: str, actor: str, at: datetime) -> None:
    _need_b(b, "review")
    if not reason.strip():
        raise FlowError("写驳回原因，申请人按原因补材料后可重新扫码")
    b.status, b.reviewer, b.review_note = "rejected", actor, reason.strip()[:200]
    log(db, "binding", b.id, actor, "审核驳回", reason.strip(), at)


def visit(db: Session, b: DeviceBinding, reached: bool, note: str, actor: str, at: datetime) -> None:
    """激活后电话回访：会不会用、装得对不对。3 次没接通按未接通记已回访"""
    _need_b(b, "active")
    if not reached:
        b.visit_tries += 1
        log(db, "binding", b.id, actor, f"回访未接通（第 {b.visit_tries} 次）", note, at)
        if b.visit_tries >= rules.BINDING_VISIT_TRIES:
            b.status, b.visited_at, b.visit_note = "visit", at, f"{b.visit_tries} 次没接通"
            log(db, "binding", b.id, actor, "回访未接通，结束回访", "", at)
        return
    if not note.strip():
        raise FlowError("写一下居民怎么说")
    b.status, b.visited_at, b.visit_note = "visit", at, note.strip()[:200]
    log(db, "binding", b.id, actor, "电话回访", note.strip(), at)


def unbind(db: Session, b: DeviceBinding, reason: str, recycle: bool, actor: str, at: datetime) -> None:
    """解绑：设备停止为这户服务。留在原位等重新绑定，或回收入库（可再投到别处）"""
    _need_b(b, "active", "visit")
    if not reason.strip():
        raise FlowError("写解绑原因")
    d = b.device
    if open_alarms(db, d):
        raise FlowError("设备还有没关闭的告警，先在运维监控处理完再解绑")
    b.status, b.ended_at, b.end_reason = "unbound", at, reason.strip()[:200]
    log(db, "binding", b.id, actor, "解绑", reason.strip(), at)
    d.activated_at = None
    if recycle:
        d.project_id, d.community_id, d.place, d.household = None, None, "", False
        _set(db, d, "stock", at)
        log(db, "device", d.id, actor, "解绑并回收入库", f"{b.no}：{reason.strip()}", at)
    else:
        _set(db, d, "install", at)
        log(db, "device", d.id, actor, "解绑，留在原位待重新绑定", f"{b.no}：{reason.strip()}", at)


def visit_late(b: DeviceBinding, now: datetime) -> bool:
    return b.status == "active" and bool(b.visit_due) and b.visit_due < now


# ======================= 运维监控 =======================


def level_of(kind: str, type_: str) -> str:
    urgent = rules.ALARM_URGENT.get(kind, ())
    return "urgent" if urgent == "all" or type_ in urgent else "normal"


def open_alarms(db: Session, d: Device) -> list[DeviceAlarm]:
    return list(
        db.scalars(select(DeviceAlarm).where(DeviceAlarm.device_id == d.id, DeviceAlarm.status.in_(rules.ALARM_OPEN)))
    )


def _down(db: Session, d: Device, skip: DeviceAlarm | None = None) -> bool:
    """还有没恢复的离线 / 故障告警"""
    return any(
        a is not skip and a.kind in rules.ALARM_DOWN_KINDS and a.status in ("alarm", "ack", "dispatch", "fix")
        for a in open_alarms(db, d)
    )


KIND_TEXT = {
    "offline": "设备离线（心跳中断）",
    "battery": "电量低于 15%",
    "fault": "设备自检故障",
    "trigger": "探测到异常（烟雾 / 积水）",
}


def open_alarm(
    db: Session,
    d: Device,
    kind: str,
    at: datetime,
    *,
    source: str = "device",
    detail: str = "",
    ticket: Ticket | None = None,
    self_recover_at: datetime | None = None,
    actor: str = SIM_DEVICE,
) -> DeviceAlarm:
    """开一条告警。同一台设备同类告警还没恢复的，不重复开单，记一次「又报了」"""
    if kind not in rules.ALARM_KINDS:
        raise FlowError("告警类型不对")
    if kind == "battery" and not rules.DEVICE_TYPES[d.type].get("battery"):
        raise FlowError(f"{type_name(d.type)}没有电池")
    if kind == "trigger" and not rules.DEVICE_TYPES[d.type].get("trigger"):
        raise FlowError(f"{type_name(d.type)}不是探测类设备")
    if d.status not in rules.DEVICE_IN_SERVICE:
        raise FlowError(f"设备是「{rules.DEVICE_STATUS[d.status]}」，不在网，不会有告警")
    for a in open_alarms(db, d):
        if a.kind == kind and a.status in ("alarm", "ack", "dispatch", "fix"):
            a.repeats += 1
            if ticket and not a.ticket_id:
                a.ticket_id = ticket.id
            log(db, "alarm", a.id, actor, f"又报了一次（第 {a.repeats + 1} 次）", detail, at)
            return a
    level = level_of(kind, d.type)
    lim = rules.ALARM_LIMIT[level]
    a = DeviceAlarm(
        no=_day_no(db, DeviceAlarm.no, "GJ", at),
        device_id=d.id,
        kind=kind,
        level=level,
        source=source,
        ticket_id=ticket.id if ticket else None,
        detail=(detail or KIND_TEXT[kind])[:200],
        at=at,
        ack_due=at + timedelta(minutes=lim["ack"]),
        recover_due=at + timedelta(minutes=lim["recover"]),
        self_recover_at=self_recover_at,
    )
    db.add(a)
    db.flush()
    what = f"{rules.ALARM_SOURCES[source]}：{rules.ALARM_KINDS[kind]}"
    log(db, "alarm", a.id, actor, what, f"{type_name(d.type)} {d.sn} · {a.detail}", at)
    if kind in rules.ALARM_DOWN_KINDS and d.status == "use":
        _set(db, d, "fault", at)
        log(db, "device", d.id, SYSTEM, f"{rules.ALARM_KINDS[kind]}，转运维监控", a.no, at)
    return a


def _need_a(a: DeviceAlarm, *status: str) -> None:
    if a.status not in status:
        raise FlowError(f"告警现在是「{rules.ALARM_STATUS[a.status]}」，不能这样操作")


def _late(at: datetime, due: datetime | None) -> str:
    m = (at - due).total_seconds() / 60 if due else 0
    return f"（超时 {m:.0f} 分钟）" if m > 0 else ""


def ack(db: Session, a: DeviceAlarm, actor: str, at: datetime) -> None:
    _need_a(a, "alarm")
    a.status, a.acked_at = "ack", at
    log(db, "alarm", a.id, actor, "值班确认" + _late(at, a.ack_due), "", at)


def false_alarm(db: Session, a: DeviceAlarm, note: str, actor: str, at: datetime) -> None:
    """判为误报：不派单直接关。同一设备 7 天内误报 3 次提示检查安装位置"""
    _need_a(a, "alarm", "ack")
    if a.kind not in rules.ALARM_FALSE_KINDS:
        raise FlowError(f"{rules.ALARM_KINDS[a.kind]}是设备真实状态，不能判误报")
    if not note.strip():
        raise FlowError("写一下判断依据")
    a.acked_at = a.acked_at or at
    a.status, a.closed_at, a.close_kind, a.close_note = "close", at, "false", note.strip()[:200]
    log(db, "alarm", a.id, actor, "判为误报，关闭", note.strip(), at)
    _back_in_use(db, a, actor, at)
    hint = false_hint(db, a.device, at)
    if hint:
        log(db, "device", a.device_id, SYSTEM, "频繁误报", hint, at)


def remote_fix(db: Session, a: DeviceAlarm, note: str, actor: str, at: datetime) -> None:
    """不用上门：通知住户换电池 / 远程重启 / 电话确认安全"""
    _need_a(a, "ack")
    if not note.strip():
        raise FlowError("写一下怎么处理的")
    a.handler = "remote"
    _recover(db, a, note.strip(), actor, at)


def dispatch(db: Session, a: DeviceAlarm, handler: str, provider_id: int | None, actor: str, at: datetime) -> None:
    """派运维单：维修服务商（这个小区在接单、证照有效、没停派），或质保期内的硬件故障让资产方换新"""
    _need_a(a, "ack")
    d = a.device
    if handler == "provider":
        p = db.get(Provider, provider_id) if provider_id else None
        cats = rules.FIXER_CATEGORIES[d.type]
        if not p or p.category not in cats:
            raise FlowError(f"{type_name(d.type)}要派{' / '.join(cats)}服务商")
        if not qualify.onboarded(p) or d.community_id not in qualify.coverage(p):
            raise FlowError(f"{p.short}不在这个小区接单")
        block = qualify.dispatch_block(p, at)
        if block:
            raise FlowError(f"{p.short}：{block}")
        a.provider_id, who = p.id, p.short
    elif handler == "warranty":
        if a.kind != "fault":
            raise FlowError("资产方质保只管硬件故障")
        if cn_date(at) > d.warranty_to:
            raise FlowError(f"质保到 {d.warranty_to} 已过，派维修服务商")
        a.provider_id, who = None, owner_name(d.owner)
    else:
        raise FlowError("选派给谁")
    lim = rules.ALARM_LIMIT[a.level]
    a.handler, a.dispatched_at = handler, at
    a.arrive_due = at + timedelta(minutes=lim["arrive"])
    a.work_no = _day_no(db, DeviceAlarm.work_no, "YW", at)
    a.status = "dispatch"
    log(
        db,
        "alarm",
        a.id,
        actor,
        f"派运维单给{who}",
        f"运维单 {a.work_no}；{rules.ALARM_LEVELS[a.level]}，{lim['arrive'] // 60} 小时内到场",
        at,
    )


def _fixer(a: DeviceAlarm) -> str:
    return (a.provider.short if a.provider else owner_name(a.device.owner)) + "（模拟）"


def arrive(db: Session, a: DeviceAlarm, at: datetime) -> None:
    """（模拟维修方）师傅到场"""
    _need_a(a, "dispatch")
    a.status, a.arrived_at = "fix", at
    log(db, "alarm", a.id, _fixer(a), "师傅到场处理" + _late(at, a.arrive_due), a.work_no, at)


def repaired(db: Session, a: DeviceAlarm, note: str, at: datetime) -> None:
    """（模拟维修方）修好，设备恢复上线"""
    _need_a(a, "fix")
    if not note.strip():
        raise FlowError("写一下怎么修的")
    _recover(db, a, note.strip(), _fixer(a), at)


def _recover(db: Session, a: DeviceAlarm, note: str, actor: str, at: datetime) -> None:
    a.status, a.recovered_at, a.recover_note = "recover", at, note[:200]
    log(db, "alarm", a.id, actor, "设备恢复" + _late(at, a.recover_due), note, at)
    _back_in_use(db, a, actor, at)


def self_recover(db: Session, a: DeviceAlarm) -> None:
    """（模拟设备）网络抖动，到点自己恢复在线"""
    _recover(db, a, "设备自行恢复在线（网络抖动）", SIM_DEVICE, a.self_recover_at)


def fixers(db: Session, d: Device, at: datetime) -> list[dict]:
    """能接这台设备运维单的服务商：能修这类设备（rules.FIXER_CATEGORIES）、在这个小区接单；block 非空的不能派"""
    out = []
    cats = rules.FIXER_CATEGORIES[d.type]
    for p in db.scalars(select(Provider).where(Provider.category.in_(cats)).order_by(Provider.id)):
        if not qualify.onboarded(p) or d.community_id not in qualify.coverage(p):
            continue
        out.append({"id": p.id, "name": p.short, "category": p.category, "block": qualify.dispatch_block(p, at)})
    return out


def _back_in_use(db: Session, a: DeviceAlarm, actor: str, at: datetime) -> None:
    d = a.device
    if d.status == "fault" and not _down(db, d, a):
        _set(db, d, "use", at)
        log(db, "device", d.id, actor, "恢复在用", a.no, at)


def close(db: Session, a: DeviceAlarm, note: str, actor: str, at: datetime, admin: bool) -> None:
    _need_a(a, "recover")
    if a.escalated and not admin:
        raise FlowError("这条告警已升级给主管，要主管（管理员）来关闭")
    a.status, a.closed_at, a.close_kind, a.close_note = "close", at, "done", note.strip()[:200]
    log(db, "alarm", a.id, actor, "关闭告警", note.strip() or "确认设备运行正常", at)


def _escalate(db: Session, a: DeviceAlarm, reason: str, at: datetime) -> None:
    a.escalated, a.escalate_reason = True, reason[:80]
    log(db, "alarm", a.id, SYSTEM, "升级给主管", f"{reason}；之后要主管（管理员）关闭", at)


def alarm_flags(a: DeviceAlarm, now: datetime) -> dict:
    """超时现算，不存"""
    return {
        "ack_late": a.status == "alarm" and a.ack_due < now,
        "arrive_late": a.status == "dispatch" and bool(a.arrive_due) and a.arrive_due < now,
        "recover_late": a.status in ("alarm", "ack", "dispatch", "fix") and a.recover_due < now,
    }


# ======================= 到点处理 =======================


def tick(db: Session, now: datetime) -> int:
    """到点处理：申请 5 分钟后系统核对；激活的设备首次上报心跳转在用；设备自己恢复（模拟的网络抖动）；
    告警超时升级给主管（按时限那一刻记）；恢复 24 小时的告警自动关闭。返回处理了几步。"""
    n = 0
    due = now - timedelta(minutes=rules.BINDING_CHECK_MIN)
    for b in db.scalars(select(DeviceBinding).where(DeviceBinding.status == "apply", DeviceBinding.created_at <= due)):
        check(db, b, b.created_at + timedelta(minutes=rules.BINDING_CHECK_MIN))
        n += 1
    beat = now - timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN)
    for d in db.scalars(select(Device).where(Device.status == "active", Device.activated_at <= beat)):
        heartbeat(db, d, d.activated_at + timedelta(minutes=rules.DEVICE_HEARTBEAT_MIN))
        n += 1
    rows = list(db.scalars(select(DeviceAlarm).where(DeviceAlarm.status.in_(rules.ALARM_OPEN))))
    for a in rows:
        if a.self_recover_at and a.self_recover_at <= now and a.status in ("alarm", "ack", "dispatch", "fix"):
            self_recover(db, a)
            n += 1
        if not a.escalated:
            late = []
            if a.ack_due < (a.acked_at or a.recovered_at or now):
                late.append((a.ack_due, f"超过 {rules.ALARM_LIMIT[a.level]['ack']} 分钟没确认"))
            if a.arrive_due and a.arrive_due < (a.arrived_at or a.recovered_at or now):
                late.append((a.arrive_due, "师傅超时未到场"))
            if a.recover_due < (a.recovered_at or now):
                late.append((a.recover_due, f"超过 {rules.ALARM_LIMIT[a.level]['recover'] // 60} 小时没恢复"))
            if late:
                at, why = min(late)
                _escalate(db, a, why, at)
                n += 1
        if a.status == "recover" and not a.escalated:
            t = a.recovered_at + timedelta(hours=rules.ALARM_AUTO_CLOSE_H)
            if t <= now:
                a.status, a.closed_at, a.close_kind = "close", t, "auto"
                a.close_note = f"恢复 {rules.ALARM_AUTO_CLOSE_H} 小时没再报"
                log(db, "alarm", a.id, SYSTEM, "自动关闭", a.close_note, t)
                n += 1
    return n


# ======================= 模拟：设备上报、接口推送（按天补到昨天） =======================

# 每台在用设备每天报各类告警的概率（模拟外部世界）
SIM_OFFLINE = {"door": 0.004, "smoke": 0.002, "water": 0.002, "elder": 0.012, "edge": 0.003, "camera": 0.006}
SIM_BATTERY = 0.002
SIM_FAULT = 0.0006
SIM_TRIGGER = 0.0015
SIM_SELF_RECOVER = 0.5  # 离线的一半是网络抖动，几十分钟到几小时自己恢复
SIM_API = {"slow": 0.01, "down": 0.004}  # 投放中的项目每天接口延迟 / 中断的概率（延迟当天恢复，中断要资产方修）


def simulate_day(db: Session, day: date) -> list[DeviceAlarm]:
    """一天里设备上报的告警、接口推送情况（外部世界）。只看当天开始时在用的设备"""
    rnd = random.Random(f"device-{day}")
    base = cn_day_start(day)
    out = []
    devices = list(db.scalars(select(Device).where(Device.status == "use").order_by(Device.id)))
    for d in devices:
        ty = rules.DEVICE_TYPES[d.type]
        draws = [("offline", SIM_OFFLINE[d.type]), ("fault", SIM_FAULT)]
        if ty.get("battery"):
            draws.append(("battery", SIM_BATTERY))
        if ty.get("trigger"):
            draws.append(("trigger", SIM_TRIGGER))
        for kind, p in draws:
            if rnd.random() >= p:
                continue
            at = base + timedelta(minutes=rnd.randint(0, 24 * 60 - 1))
            if d.used_at and at <= d.used_at:
                continue
            back = None
            if kind == "offline" and rnd.random() < SIM_SELF_RECOVER:
                back = at + timedelta(minutes=rnd.randint(20, 240))
            out.append(open_alarm(db, d, kind, at, self_recover_at=back))
            break
    for p in db.scalars(select(AssetProject).where(AssetProject.stage == "deploy").order_by(AssetProject.id)):
        if p.live_at and p.live_at > base:
            continue
        r = rnd.random()
        at = base + timedelta(hours=rnd.randint(1, 20))
        if p.api == "slow":
            api_change(db, p, "ok", "推送延迟恢复正常", at)
        elif p.api == "ok" and r < SIM_API["down"]:
            api_change(db, p, "down", "推送中断，重试 3 次失败", at)
        elif p.api == "ok" and r < SIM_API["down"] + SIM_API["slow"]:
            api_change(db, p, "slow", f"推送延迟 {rnd.randint(10, 40)} 分钟", at)
    db.flush()
    return out


def sim_tick(db: Session, now: datetime) -> int:
    """补模拟到昨天（游标存在 Setting）"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, "device_until")
    n = 0
    if cur:
        day = date.fromisoformat(cur) + timedelta(days=1)
        while day <= yesterday:
            simulate_day(db, day)
            day += timedelta(days=1)
            n += 1
    if cur != yesterday.isoformat():
        set_setting(db, "device_until", yesterday.isoformat())
    return n


# ======================= 统计（现算） =======================


def states_by_device(db: Session, ids: list[int], before: datetime) -> dict[int, list[DeviceState]]:
    out: dict[int, list[DeviceState]] = {}
    if not ids:
        return out
    for s in db.scalars(
        select(DeviceState).where(DeviceState.device_id.in_(ids), DeviceState.at < before).order_by(DeviceState.at)
    ):
        out.setdefault(s.device_id, []).append(s)
    return out


def state_at(states: list[DeviceState], t: datetime) -> DeviceState | None:
    """t 之前最后一次状态变化（states 按时间排好）"""
    cur = None
    for s in states:
        if s.at >= t:
            break
        cur = s
    return cur


def status_at(states: list[DeviceState], t: datetime) -> str | None:
    s = state_at(states, t)
    return s.status if s else None


def use_days(db: Session, p: AssetProject, period: str) -> dict[str, int]:
    """项目这个账期每类设备的「台·天」：某台设备某天日终（北京时间 24 点）在用、且当时投在这个项目，算 1 天
    （离线 / 故障没恢复、没激活、解绑回收、报废的天不算）"""
    start, end = period_range(period)
    ids = list(db.scalars(select(DeviceState.device_id).where(DeviceState.project_id == p.id).distinct()))
    states = states_by_device(db, ids, end)
    types = dict(db.execute(select(Device.id, Device.type).where(Device.id.in_(ids))).all()) if ids else {}
    first = cn_date(start)
    ends = [cn_day_start(first + timedelta(days=i + 1)) for i in range((cn_date(end) - first).days)]
    out: dict[str, int] = {}
    for did, ss in states.items():
        n = 0
        for t in ends:
            s = state_at(ss, t)
            n += bool(s and s.status == "use" and s.project_id == p.id)
        if n:
            out[types[did]] = out.get(types[did], 0) + n
    return out


def fee_lines(db: Session, owner: str, period: str) -> list[tuple[float, ProfitLine]]:
    """资产方分润的收入来源之一：设备服务费。每个投放项目一行：
    Σ 每类设备「台·天」× 月服务费 ÷ 当月天数 = 服务费；× 项目协议的资产方比例 = 应分。返回 [(服务费, 行)]"""
    y, m = map(int, period.split("-"))
    dim = calendar.monthrange(y, m)[1]
    out = []
    for p in db.scalars(select(AssetProject).where(AssetProject.owner == owner).order_by(AssetProject.id)):
        by_type = use_days(db, p, period)
        if not by_type:
            continue
        base = round(sum(n * rules.DEVICE_TYPES[t]["fee"] / dim for t, n in by_type.items()), 2)
        parts = "，".join(f"{type_name(t)} {n} 台·天 × ¥{rules.DEVICE_TYPES[t]['fee']}/月" for t, n in by_type.items())
        note = f"{p.name}：{parts} ÷ {dim} 天 = ¥{base:g} × {p.share * 100:g}%"
        out.append((base, ProfitLine(kind="device_fee", amount=round(base * p.share, 2), ref=p.no, note=note[:200])))
    return out


def income_lines(
    db: Session, owner: str, period: str, income: dict[str, float], kind: str, label: str
) -> list[tuple[float, ProfitLine]]:
    """按 SN 给的一类收入（如算力模块的边缘盒子闲时出租收入）→ 资产方分润行：只取这家资产方的设备，
    归到账期内设备最后所在的投放项目，每个项目一行 = 收入合计 × 项目协议的资产方比例。返回 [(收入, 行)]"""
    _, end = period_range(period)
    devs = list(db.scalars(select(Device).where(Device.sn.in_(list(income)), Device.owner == owner)))
    states = states_by_device(db, [d.id for d in devs], end)
    by_project: dict[int, list[tuple[str, float]]] = {}
    for d in devs:
        pids = [s.project_id for s in states.get(d.id, []) if s.project_id]
        if pids and income[d.sn]:
            by_project.setdefault(pids[-1], []).append((d.sn, income[d.sn]))
    out = []
    for pid in sorted(by_project):
        p = db.get(AssetProject, pid)
        rows = sorted(by_project[pid])
        base = round(sum(v for _, v in rows), 2)
        parts = "、".join(f"{sn} ¥{v:g}" for sn, v in rows)
        note = f"{p.name}：{label} {parts}，合计 ¥{base:g} × {p.share * 100:g}%"
        out.append((base, ProfitLine(kind=kind, amount=round(base * p.share, 2), ref=p.no, note=note[:200])))
    return out


def online_now(db: Session) -> dict:
    """此刻：在网设备（在用 + 故障）、其中离线 / 故障没恢复的台数、在线率"""
    total = db.scalar(select(func.count(Device.id)).where(Device.status.in_(rules.DEVICE_IN_SERVICE))) or 0
    down = db.scalar(select(func.count(Device.id)).where(Device.status == "fault")) or 0
    return {"total": total, "down": down, "rate": round((total - down) / total, 4) if total else None}


def daily_offline(db: Session, days: int, now: datetime) -> list[dict]:
    """近 days 天每天：在网台数（日终）、出现过离线 / 故障的设备台数、在线率 = 1 - 离线台数 / 在网台数"""
    today = cn_date(now)
    first = today - timedelta(days=days - 1)
    start = cn_day_start(first)
    alarms = list(
        db.scalars(
            select(DeviceAlarm).where(
                DeviceAlarm.kind.in_(rules.ALARM_DOWN_KINDS),
                DeviceAlarm.close_kind != "false",
                DeviceAlarm.at < cn_day_start(today + timedelta(days=1)),
            )
        )
    )
    alarms = [a for a in alarms if (a.recovered_at or a.closed_at or now) >= start]
    ids = list(db.scalars(select(Device.id)))
    states = states_by_device(db, ids, cn_day_start(today + timedelta(days=1)))
    out = []
    for i in range(days):
        day = first + timedelta(days=i)
        a, b = cn_day_start(day), min(cn_day_start(day + timedelta(days=1)), now)
        total = sum(status_at(ss, b) in rules.DEVICE_IN_SERVICE for ss in states.values())
        off = {x.device_id for x in alarms if x.at < b and (x.recovered_at or x.closed_at or now) > a}
        out.append(
            {
                "day": day.isoformat(),
                "total": total,
                "off": len(off),
                "rate": round(1 - len(off) / total, 4) if total else None,
            }
        )
    return out
