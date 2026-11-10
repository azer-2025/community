"""服务商能不能接单、能接多少、在哪接、权重多少——全部按入驻环节、证照有效期现算，不存开关。

派单打分（fulfil.candidates）、入驻 / 资质 / 接入页面都用这里，口径只有一份。
day 一律是北京时间的日期：证照「有效期至 11-03」= 11-03 当天还有效，11-04 起过期。
"""

from datetime import date, datetime

from . import rules
from .models import Credential, Provider
from .timeutil import cn_date


def required(category: str) -> tuple[list[str], list[str]]:
    """这个品类要交的企业证照、从业人员证照"""
    return rules.COMPANY_BASE + rules.COMPANY_EXTRA.get(category, []), rules.STAFF_CERTS.get(category, [])


def cert_state(c: Credential, day: date) -> str:
    """ok 有效 / expired 已过期 / fail 不通过 / manual 待人工复核 / wait 待核验"""
    if c.result == "pass":
        return "expired" if c.expire_on and c.expire_on < day else "ok"
    return c.result


def days_left(c: Credential, day: date) -> int | None:
    return (c.expire_on - day).days if c.expire_on else None


def _bad(state: str) -> bool:
    return state in ("expired", "fail")


STATE_TEXT = {"expired": "已过期", "fail": "核验不通过", "manual": "待人工复核", "wait": "待核验"}


def material_gaps(p: Provider, day: date) -> list[str]:
    """按品类要求逐项看材料：缺哪份、哪份没过。资质核验通过、正式接单都要求这里为空。"""
    company, staff = required(p.category)
    gaps = []
    for kind in company:
        cs = [c for c in p.credentials if c.kind == kind and not c.holder]
        if not cs:
            gaps.append(f"缺{kind}")
        elif not any(cert_state(c, day) == "ok" for c in cs):
            gaps.append(f"{kind}{STATE_TEXT[cert_state(cs[-1], day)]}")
    for kind in staff:
        cs = [c for c in p.credentials if c.kind == kind and c.holder]
        if not cs:
            gaps.append(f"缺从业人员{kind}")
        elif not any(cert_state(c, day) == "ok" for c in cs):
            gaps.append(f"没有持有效{kind}的人员")
    return gaps


def missing_uploads(p: Provider) -> list[str]:
    """还没上传的材料（受理时要求传齐）"""
    company, staff = required(p.category)
    have = {(c.kind, bool(c.holder)) for c in p.credentials}
    return [k for k in company if (k, False) not in have] + [f"从业人员{k}" for k in staff if (k, True) not in have]


def off_duty(p: Provider, day: date) -> list[str]:
    """停岗人员：任一张从业证照过期或核验不通过"""
    return sorted({c.holder for c in p.credentials if c.holder and _bad(cert_state(c, day))})


def company_problem(p: Provider, day: date) -> str:
    """整个服务商停派的问题：企业证照没有一张有效的（过期 / 不通过 / 还在复核），或某类岗位一个有效持证人都没有"""
    return "、".join(material_gaps(p, day))


def dispatch_block(p: Provider, at: datetime) -> str:
    """不能派单的原因；空串 = 可以派"""
    if p.rejected or p.stage not in rules.DISPATCHABLE_STAGES:
        return f"还没上线（{rules.ONBOARD_STAGES[p.stage]}）"
    if p.paused:
        return f"暂停接入：{p.pause_reason}"
    problem = company_problem(p, cn_date(at))
    return f"{problem}，暂停派单" if problem else ""


def capacity(p: Provider, at: datetime) -> int:
    """签约的在手单上限，每停岗一个人减 STAFF_CAPACITY"""
    return max(0, p.capacity - len(off_duty(p, cn_date(at))) * rules.STAFF_CAPACITY)


def coverage(p: Provider) -> list[int]:
    """能接单的小区：试运营只在指定的 1 个小区"""
    return [p.trial_community_id] if p.stage == "trial" else list(p.communities)


def weight(p: Provider) -> float:
    """派单权重：SLA 等级权重，试运营再减半"""
    w = rules.GRADE_WEIGHT.get(p.grade, 1.0)
    return w * rules.TRIAL_WEIGHT if p.stage == "trial" else w


def onboarded(p: Provider) -> bool:
    """入驻完成到能接单的阶段（不管眼下是否被证照 / 暂停卡住）"""
    return not p.rejected and p.stage in rules.DISPATCHABLE_STAGES


def rate_for(p: Provider, period: str) -> float | None:
    """某账期生效的分成比例：from_period ≤ 账期里最新的一条；签约前没有"""
    rs = [r for r in p.rates if r.from_period <= period]
    return rs[-1].rate if rs else None
