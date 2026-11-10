"""服务商入驻、资质核验、接入配置的流转。

提交申请 → 初审 → 资质核验 → 签约 → 接入配置（沙箱联调 → 上线验收）→ 试运营 → 正式上线；正式上线前任一步可驳回。
服务商、外部核验接口这一侧的动作（上传材料、接口返回、跑联调用例）在原型里是模拟的，actor 标「（模拟）」；
运营这一侧的判断规则是真的。所有函数带 at，造演示数据时按历史时间回放，走的是同一套规则。
"""

import re
import zlib
from datetime import date, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import qualify, rules
from .fulfil import FlowError, current_period, log, window_metrics
from .models import Community, Credential, Provider, ProviderRate, ServiceOrder
from .timeutil import cn_date, cn_day_start

SIM = "服务商（模拟）"
CREDIT_CODE = re.compile(r"^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$")


def plog(db: Session, p: Provider, actor: str, action: str, note: str = "", at=None) -> None:
    log(db, "provider", p.id, actor, action, note, at, p.id)


def clog(db: Session, c: Credential, actor: str, action: str, note: str = "", at=None) -> None:
    log(db, "cred", c.id, actor, action, note, at, c.provider_id)


def _label(c: Credential) -> str:
    return f"{c.kind}（{c.holder}）" if c.holder else c.kind


def _need_stage(p: Provider, *stages: str) -> None:
    if p.rejected:
        raise FlowError(f"已在「{rules.ONBOARD_STAGES[p.stage]}」驳回，等服务商补交后重新提交")
    if p.stage not in stages:
        allowed = "、".join(rules.ONBOARD_STAGES[s] for s in stages)
        raise FlowError(f"现在在「{rules.ONBOARD_STAGES[p.stage]}」，只有「{allowed}」才能这样操作")


def _communities(db: Session, ids: list[int]) -> list[int]:
    ids = list(dict.fromkeys(ids))
    if not ids:
        raise FlowError("至少选一个覆盖小区")
    ok = {c.id for c in db.scalars(select(Community).where(Community.id.in_(ids), Community.active))}
    if set(ids) - ok:
        raise FlowError("有小区不存在或已停用")
    return ids


# ---------------- 申请 ----------------


def apply(
    db: Session,
    *,
    name: str,
    short: str,
    category: str,
    communities: list[int],
    legal: str,
    phone: str,
    credit_code: str,
    staff: int,
    channel: str,
    actor: str,
    at: datetime,
) -> Provider:
    """提交入驻申请（服务商在门户自助提交，或运营电话 / 线下收集后代录）"""
    name, short = name.strip(), short.strip() or name.strip()[:8]
    if not name:
        raise FlowError("申请方名称不能为空")
    if category not in rules.CATEGORIES:
        raise FlowError("没有这个服务品类")
    if db.scalar(select(Provider.id).where(Provider.name == name)):
        raise FlowError("这个申请方已经提交过入驻申请")
    if staff < 1:
        raise FlowError("从业人数至少 1 人")
    seq = (db.scalar(select(Provider.id).order_by(Provider.id.desc()).limit(1)) or 0) + 1
    p = Provider(
        code=f"p{seq}",
        name=name,
        short=short[:20],
        category=category,
        communities=_communities(db, communities),
        legal=legal.strip(),
        phone=phone.strip(),
        credit_code=credit_code.strip().upper(),
        staff=staff,
        channel=channel,
        stage="submit",
        submitted_at=at,
        handler="" if channel == "门户自助" else actor,
    )
    db.add(p)
    db.flush()
    company, staff_kinds = qualify.required(category)
    plog(
        db,
        p,
        actor,
        "提交入驻申请" if channel == "门户自助" else "运营代录申请",
        f"{category}；要交 {len(company) + len(staff_kinds)} 类材料",
        at,
    )
    return p


# ---------------- 材料与核验 ----------------


def _method(kind: str) -> str:
    return rules.CERT_METHOD.get(kind, rules.CERT_DEFAULT_METHOD)


def _verify(db: Session, c: Credential, at: datetime, result: str | None, note: str) -> None:
    """自动核验（接口 / OCR，原型里是模拟接口）：过期的直接不通过；result 可以模拟接口查不到、识别不清"""
    day = cn_date(at)
    if c.expire_on and c.expire_on < day:
        c.result, c.note = "fail", f"证件已过期（{c.expire_on:%Y-%m-%d} 到期）"
    elif result:
        c.result, c.note = result, note
    else:
        c.result, c.note = "pass", ""
    action = {"pass": "核验通过", "fail": "核验不通过", "manual": "识别不清，转人工复核"}[c.result]
    clog(db, c, f"{c.method}（模拟）", action, c.note or "与登记信息一致", at)


def upload(
    db: Session,
    p: Provider,
    kind: str,
    *,
    holder: str = "",
    no: str,
    expire_on: date | None,
    at: datetime,
    result: str | None = None,
    note: str = "",
) -> Credential:
    """服务商上传一份证照，系统自动核验。result / note 用来模拟接口返回（查不到、识别不清）。"""
    company, staff = qualify.required(p.category)
    if kind not in (staff if holder else company):
        raise FlowError(f"{p.category}不需要交{'从业人员' if holder else '企业'}{kind}")
    c = Credential(
        provider_id=p.id, kind=kind, holder=holder, no=no, method=_method(kind), expire_on=expire_on, uploaded_at=at
    )
    db.add(c)
    p.credentials.append(c)
    db.flush()
    clog(db, c, SIM, "上传证照", f"编号 {no}；有效期至 {expire_on or '长期'}", at)
    _verify(db, c, at, result, note)
    return c


def review(db: Session, c: Credential, ok: bool, note: str, actor: str, at: datetime) -> None:
    """人工复核：核对原件 / 打电话给发证机关后改判。不通过要写原因（会发给服务商）。"""
    if not ok and not note.strip():
        raise FlowError("判不通过要写原因，会发给服务商")
    before = qualify.cert_state(c, cn_date(at))
    if ok and c.expire_on and c.expire_on < cn_date(at):
        raise FlowError("证件已过期，人工也不能判通过，要服务商换新证")
    c.result, c.note = ("pass", "") if ok else ("fail", note.strip())
    clog(db, c, actor, "人工复核通过" if ok else "人工复核不通过", note or "核对原件无误", at)
    _effect(db, c, before, at)


def renew(db: Session, c: Credential, no: str, expire_on: date | None, at: datetime) -> None:
    """服务商换新证（模拟）：编号、有效期换成新的，重新自动核验；提醒档位清零"""
    before = qualify.cert_state(c, cn_date(at))
    c.no, c.expire_on, c.notified, c.uploaded_at = no, expire_on, "", at
    clog(db, c, SIM, "上传新证", f"编号 {no}；有效期至 {expire_on or '长期'}", at)
    _verify(db, c, at, None, "")
    _effect(db, c, before, at)


def notify(db: Session, c: Credential, actor: str, at: datetime) -> None:
    clog(db, c, actor, "通知补交 / 换证", "短信 + 门户站内信", at)


def _effect(db: Session, c: Credential, before: str, at: datetime) -> None:
    """证照好坏变了，对接单的影响记一笔（停派 / 恢复是现算的，这里只留痕）"""
    after = qualify.cert_state(c, cn_date(at))
    p = c.provider
    if not qualify.onboarded(p) or (before == "ok") == (after == "ok"):
        return
    if after == "ok":
        block = qualify.dispatch_block(p, at)
        clog(
            db,
            c,
            "系统",
            "恢复",
            f"{c.holder} 恢复上岗" if c.holder else ("恢复派单" if not block else f"本证已恢复；仍有问题：{block}"),
            at,
        )
    else:
        clog(
            db,
            c,
            "系统",
            "暂停",
            f"{c.holder} 停岗，在手单上限 -{rules.STAFF_CAPACITY}" if c.holder else f"{p.short} 暂停派单",
            at,
        )


def simulate_materials(db: Session, p: Provider, at: datetime) -> int:
    """模拟服务商把还没传的材料一次传齐（有效期都正常）"""
    company, staff = qualify.required(p.category)
    have = {(c.kind, bool(c.holder)) for c in p.credentials}
    n = 0
    day = cn_date(at)
    for kind in company:
        if (kind, False) not in have:
            upload(
                db,
                p,
                kind,
                no=_fake_no(p, kind),
                expire_on=None if kind in ("法人身份证", "对公账户证明") else day + timedelta(days=365 * 5),
                at=at,
            )
            n += 1
    people = _staff_names(p)
    for kind in staff:
        if (kind, True) not in have:
            for name in people:
                upload(
                    db,
                    p,
                    kind,
                    holder=name,
                    no=_fake_no(p, kind + name),
                    expire_on=day + timedelta(days=365),
                    at=at,
                )
                n += 1
    return n


def _fake_no(p: Provider, kind: str) -> str:
    return f"{zlib.crc32(f'{p.code}{kind}'.encode()) % 10**10:010d}"


STAFF_NAMES = ["何桂兰", "罗小梅", "周建国", "彭磊", "陈秀兰", "吴强", "肖橙", "李达", "刘芳", "赵军", "孙丽", "钱楚"]


def _staff_names(p: Provider) -> list[str]:
    """模拟上传时登记前两名从业人员"""
    i = int(p.code[1:]) * 2 % len(STAFF_NAMES)
    return [STAFF_NAMES[i], STAFF_NAMES[(i + 1) % len(STAFF_NAMES)]][: max(1, min(2, p.staff))]


# ---------------- 审核推进 ----------------


def advance(db: Session, p: Provider, note: str, actor: str, at: datetime) -> None:
    """受理 / 初审通过 / 资质核验通过：每一步有自己的放行条件"""
    _need_stage(p, "submit", "first", "qual")
    if p.stage == "submit":
        miss = qualify.missing_uploads(p)
        if miss:
            raise FlowError(f"材料没传齐，不能受理：缺{'、'.join(miss)}")
        p.stage, action = "first", "受理，进入初审"
    elif p.stage == "first":
        if not CREDIT_CODE.match(p.credit_code):
            raise FlowError("统一社会信用代码不对（18 位），初审要核对主体信息")
        if not p.legal or not p.phone:
            raise FlowError("法人、联系电话没填全")
        p.stage, action = "qual", "初审通过，转资质核验"
    else:
        gaps = qualify.material_gaps(p, cn_date(at))
        if gaps:
            raise FlowError(f"资质还有问题，不能进签约：{'、'.join(gaps)}")
        p.stage, action = "sign", "资质齐全，进入签约"
    p.handler = actor
    p.opinion = note.strip() or p.opinion
    plog(db, p, actor, action, note, at)


def reject(db: Session, p: Provider, reason: str, actor: str, at: datetime) -> None:
    """驳回（正式上线前任一步）；试运营期驳回 = 终止合作，不再派单"""
    _need_stage(p, *rules.ONBOARD_ORDER[:-1])
    if not reason.strip():
        raise FlowError("驳回要写原因，会发给服务商")
    p.rejected, p.opinion, p.handler = True, reason.strip(), actor
    plog(
        db,
        p,
        actor,
        "试运营不达标，终止合作" if p.stage == "trial" else f"{rules.ONBOARD_STAGES[p.stage]}驳回",
        reason,
        at,
    )


def resubmit(db: Session, p: Provider, at: datetime) -> int:
    """模拟服务商补交后重新提交：过期 / 不通过的证照换新证，缺的补上，回到被驳回的那一步重新审"""
    if not p.rejected:
        raise FlowError("没有被驳回，不用重新提交")
    if p.stage == "trial":
        raise FlowError("试运营终止的不能重新提交，要重新申请入驻")
    day = cn_date(at)
    n = 0
    for c in p.credentials:
        if qualify.cert_state(c, day) in ("expired", "fail"):
            renew(db, c, _fake_no(p, c.kind + "new"), day + timedelta(days=365 * 3), at)
            n += 1
    n += simulate_materials(db, p, at)
    p.rejected = False
    plog(db, p, SIM, "补交材料，重新提交", f"换 / 补了 {n} 份材料", at)
    return n


def sign(db: Session, p: Provider, rate: float, capacity: int, mode: str, actor: str, at: datetime) -> None:
    """签约：定分成比例（签约当月起生效）、在手单上限、接入方式，进入接入配置"""
    _need_stage(p, "sign")
    lo, hi = rules.SHARE_RATE_RANGE
    if not lo <= rate <= hi:
        raise FlowError(f"服务商分成比例要在 {lo * 100:g}%～{hi * 100:g}% 之间")
    if not rules.CAPACITY_RANGE[0] <= capacity <= rules.CAPACITY_RANGE[1]:
        raise FlowError("在手单上限不对")
    if mode not in rules.ACCESS_MODES:
        raise FlowError("接入方式不对")
    p.capacity, p.access_mode, p.access_status, p.cases_passed = capacity, mode, "fill", 0
    p.rates.append(ProviderRate(rate=rate, from_period=current_period(at), actor=actor, at=at, note="签约"))
    p.stage, p.handler = "config", actor
    plog(db, p, actor, "签约完成", f"服务商得 {rate * 100:g}%；在手上限 {capacity} 单；{rules.ACCESS_MODES[mode]}", at)


# ---------------- 接入配置 ----------------


def _need_access(p: Provider, *status: str) -> None:
    _need_stage(p, "config")
    if p.access_status not in status:
        raise FlowError(f"接入现在是「{rules.ACCESS_STATUS[p.access_status]}」，不能这样操作")


def start_sandbox(db: Session, p: Provider, actor: str, at: datetime) -> None:
    _need_access(p, "fill")
    p.access_status, p.cases_passed = "sandbox", 0
    plog(db, p, actor, "提交沙箱联调", f"{rules.ACCESS_CASES[p.access_mode]} 个联调用例，已发联调说明给服务商", at)


def run_cases(db: Session, p: Provider, passed: int, at: datetime) -> None:
    """模拟服务商在沙箱跑联调用例；全部通过进入上线验收"""
    _need_access(p, "sandbox")
    total = rules.ACCESS_CASES[p.access_mode]
    p.cases_passed = max(0, min(total, passed))
    done = p.cases_passed == total
    if done:
        p.access_status = "accept"
    plog(db, p, SIM, "跑联调用例", f"通过 {p.cases_passed}/{total}" + ("，待上线验收" if done else ""), at)


def accept_access(
    db: Session, p: Provider, ok: bool, trial_community: int | None, note: str, actor: str, at: datetime
) -> None:
    """上线验收：通过 → 切生产、进入试运营（只在 1 个小区接单）；不通过 → 退回联调"""
    _need_access(p, "accept")
    if not ok:
        if not note.strip():
            raise FlowError("退回联调要写原因")
        p.access_status, p.cases_passed = "sandbox", 0
        plog(db, p, actor, "验收退回联调", note, at)
        return
    if trial_community not in p.communities:
        raise FlowError("试运营小区要从签约覆盖的小区里选")
    gaps = qualify.material_gaps(p, cn_date(at))
    if gaps:
        raise FlowError(f"资质有问题，不能上线：{'、'.join(gaps)}")
    p.access_status, p.stage = "prod", "trial"
    p.trial_community_id, p.trial_started_at, p.handler = trial_community, at, actor
    c = db.get(Community, trial_community)
    plog(db, p, actor, "验收通过，进入试运营", f"切到生产；先在{c.name}接单，派单权重 ×{rules.TRIAL_WEIGHT}", at)


def update_config(
    db: Session, p: Provider, communities: list[int], capacity: int, rate: float, actor: str, at: datetime
) -> list[str]:
    """改接入配置：覆盖小区、在手上限立即生效；分成比例从下个账期起生效"""
    if p.rejected or rules.ONBOARD_ORDER.index(p.stage) < rules.ONBOARD_ORDER.index("config"):
        raise FlowError("签约后才有接入配置")
    changed = []
    ids = _communities(db, communities)
    if p.stage == "trial" and p.trial_community_id not in ids:
        raise FlowError("试运营小区不能从覆盖范围里去掉")
    if ids != p.communities:
        p.communities = ids
        changed.append("覆盖小区：" + "、".join(db.get(Community, i).name for i in ids))
    if not rules.CAPACITY_RANGE[0] <= capacity <= rules.CAPACITY_RANGE[1]:
        raise FlowError("在手单上限不对")
    if capacity != p.capacity:
        changed.append(f"在手上限 {p.capacity} → {capacity} 单")
        p.capacity = capacity
    lo, hi = rules.SHARE_RATE_RANGE
    if not lo <= rate <= hi:
        raise FlowError(f"服务商分成比例要在 {lo * 100:g}%～{hi * 100:g}% 之间")
    nxt = next_period(at)
    if abs(rate - (qualify.rate_for(p, nxt) or 0)) > 1e-9:
        r = next((r for r in p.rates if r.from_period == nxt), None)
        if r:
            r.rate, r.actor, r.at = rate, actor, at
        else:
            p.rates.append(ProviderRate(rate=rate, from_period=nxt, actor=actor, at=at, note="改配置"))
        changed.append(f"分成比例改为服务商得 {rate * 100:g}%，{nxt} 起生效")
    if not changed:
        raise FlowError("没有改动")
    plog(db, p, actor, "修改接入配置", "；".join(changed), at)
    return changed


def next_period(at: datetime) -> str:
    y, m = map(int, current_period(at).split("-"))
    return f"{y + (m == 12)}-{m % 12 + 1:02d}"


def pause(db: Session, p: Provider, reason: str, actor: str, at: datetime) -> None:
    if not qualify.onboarded(p):
        raise FlowError("试运营或正式上线的服务商才能暂停接入")
    if p.paused:
        raise FlowError("已经暂停了")
    if not reason.strip():
        raise FlowError("暂停要写原因")
    p.paused, p.pause_reason = True, reason.strip()
    plog(db, p, actor, "暂停接入", f"{reason}；不再派新单，在手的单照常做完", at)


def resume(db: Session, p: Provider, note: str, actor: str, at: datetime) -> None:
    if not p.paused:
        raise FlowError("没有暂停")
    p.paused, p.pause_reason = False, ""
    block = qualify.dispatch_block(p, at)
    plog(db, p, actor, "恢复接入", note + (f"；但仍不能派单：{block}" if block else ""), at)


# ---------------- 试运营 ----------------


def trial_eval(db: Session, p: Provider, at: datetime) -> dict:
    """试运营评估：满 TRIAL_DAYS 天、完成 ≥ TRIAL_MIN_ORDERS 单、综合分 ≥ TRIAL_PASS_SCORE 才能转正"""
    start = p.trial_started_at
    days = (cn_date(at) - cn_date(start)).days
    count, metrics = window_metrics(db, p.id, start, at, at)
    closed = len(
        db.scalars(
            select(ServiceOrder.id).where(
                ServiceOrder.provider_id == p.id, ServiceOrder.status == "closed", ServiceOrder.created_at >= start
            )
        ).all()
    )
    score = round(sum(metrics[m["key"]]["score"] * m["weight"] for m in rules.SLA_METRICS), 1)
    checks = [
        {"name": f"试运营满 {rules.TRIAL_DAYS} 天", "value": f"{days} 天", "ok": days >= rules.TRIAL_DAYS},
        {
            "name": f"完成 ≥ {rules.TRIAL_MIN_ORDERS} 单",
            "value": f"{closed} 单",
            "ok": closed >= rules.TRIAL_MIN_ORDERS,
        },
        {
            "name": f"综合分 ≥ {rules.TRIAL_PASS_SCORE}",
            "value": f"{score} 分" if count else "还没单",
            "ok": bool(count) and score >= rules.TRIAL_PASS_SCORE,
        },
    ]
    return {
        "days": days,
        "orders": count,
        "closed": closed,
        "score": score,
        "metrics": metrics,
        "checks": checks,
        "ok": all(c["ok"] for c in checks),
    }


def go_live(db: Session, p: Provider, actor: str, at: datetime) -> None:
    _need_stage(p, "trial")
    ev = trial_eval(db, p, at)
    if not ev["ok"]:
        miss = "、".join(f"{c['name']}（现在 {c['value']}）" for c in ev["checks"] if not c["ok"])
        raise FlowError(f"试运营还没达标：{miss}")
    p.stage, p.live_at, p.handler = "live", at, actor
    plog(
        db,
        p,
        actor,
        "试运营达标，正式上线",
        f"{ev['closed']} 单、{ev['score']} 分；放开到全部签约小区，派单权重恢复",
        at,
    )


# ---------------- 到期提醒（随 tick 跑） ----------------


def tick(db: Session, now: datetime) -> int:
    """证照到期前 30 / 7 天提醒；过期第二天记「暂停」。停派是现算的，这里只按当时的时间补记提醒和留痕：
    很久没打开过也会按顺序把漏掉的提醒补上，不会直接跳到过期。"""
    day = cn_date(now)
    n = 0
    rows = db.scalars(select(Credential).where(Credential.result == "pass", Credential.expire_on.is_not(None)))
    for c in rows:
        if not qualify.onboarded(c.provider) or c.notified == "expired":
            continue
        left = (c.expire_on - day).days
        for d in rules.REMIND_DAYS:
            if left <= d and (c.notified == "" or int(c.notified) > d):
                # 到那一档当天北京时间 9 点发；证照是后来才传的就按上传时间
                at = min(max(cn_day_start(c.expire_on - timedelta(days=d)) + timedelta(hours=9), c.uploaded_at), now)
                c.notified = str(d)
                note = f"{c.expire_on:%Y-%m-%d} 到期；短信 + 门户站内信通知{c.provider.short}换证"
                clog(db, c, "系统", f"到期前 {d} 天提醒", note, at)
                n += 1
        if left < 0:
            at = max(cn_day_start(c.expire_on + timedelta(days=1)), c.uploaded_at)
            c.notified = "expired"
            who = f"{c.holder} 停岗，在手单上限 -{rules.STAFF_CAPACITY}" if c.holder else f"{c.provider.short} 暂停派单"
            clog(db, c, "系统", "证照过期", f"{c.expire_on:%m-%d} 到期未换证：{who}；换新证核验通过后自动恢复", at)
            n += 1
    return n
