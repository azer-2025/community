"""智能体生态：开发者入驻、第三方智能体上架审核、分成规则。

- 开发者：注册 → 认证（企业查统一社会信用代码、个人查身份证）→ 签协议 → 可提交上架。信用分 = 100 - 近 12 个月违规扣分（现算），
  低于 60 不能再提交；冻结后名下智能体全部暂停（现算）、分润暂停发出。
- 上架：开发者提交 → 自动检测（安全、隐私、敏感话题、权限范围、评测分，按规则真跑样例问答）→ 不通过系统直接驳回并扣信用分；
  通过的人工审核 → 选 1～2 个小区灰度 → 满 7 天、调用 ≥50、差评率 ≤5% 才能正式上架；上架后可下架。
- 调用量是模拟流量（ListingDay）：tick 按天补生成，灰度只在灰度小区、上架后在全部开通 AI 的小区；开发者冻结期间没有调用。
- 分成规则：按收入类别分版本，起草 → 法务审核 → 公示 15 天 → 从某个账期起生效；分润按账期取当期生效的版本。
"""

import random
import re
from datetime import datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import rules
from .fulfil import FlowError, log, period_range
from .models import Account, Community, Developer, Listing, ListingDay, RevenueRule, RiskRule, Setting, Violation
from .timeutil import cn_date

SYSTEM = "系统"
DEV_SIM = "开发者（模拟）"


# ---------------- 开发者 ----------------


def credit(d: Developer, at: datetime) -> int:
    since = at - timedelta(days=30 * rules.VIOLATION_MONTHS)
    return max(0, rules.CREDIT_FULL - sum(v.points for v in d.violations if since <= v.at <= at))


def live_listings(d: Developer) -> list[Listing]:
    return [x for x in d.listings if x.status == "live"]


def calls_30d(db: Session, d: Developer, at: datetime) -> int:
    since = cn_date(at) - timedelta(days=30)
    return (
        db.scalar(
            select(func.sum(ListingDay.calls))
            .join(Listing, Listing.id == ListingDay.listing_id)
            .where(Listing.developer_id == d.id, ListingDay.day >= since)
        )
        or 0
    )


def level(db: Session, d: Developer, at: datetime) -> str:
    n, calls = len(live_listings(d)), calls_30d(db, d, at)
    lv = "L1"
    for k, (need_n, need_calls) in rules.DEV_LEVEL_RULE.items():
        if n >= need_n and calls >= need_calls and (k != "L3" or credit(d, at) >= rules.DEV_LEVEL_L3_CREDIT):
            lv = k
    return lv


def submit_block(d: Developer, at: datetime) -> str:
    """不能提交上架的原因；能提交返回空"""
    if d.stage != "ready":
        return f"还在「{rules.DEV_STAGES[d.stage]}」，签了开发者协议才能提交上架"
    if d.frozen:
        return "账号已冻结"
    c = credit(d, at)
    if c < rules.CREDIT_MIN_SUBMIT:
        return f"信用分 {c}，低于 {rules.CREDIT_MIN_SUBMIT} 不能提交上架"
    return ""


def register(db: Session, name: str, kind: str, contact: str, phone: str, actor: str, at: datetime) -> Developer:
    if kind not in rules.DEV_KINDS:
        raise FlowError("开发者类型不对")
    name = name.strip()
    if not name or not contact.strip():
        raise FlowError("名称、联系人要填")
    if db.scalar(select(Developer.id).where(Developer.name == name)):
        raise FlowError("这个开发者已经注册过")
    n = db.scalar(select(func.count(Developer.id))) or 0
    d = Developer(
        code=f"DEV-{1001 + n}", name=name, kind=kind, contact=contact.strip(), phone=phone.strip(), registered_at=at
    )
    db.add(d)
    db.flush()
    log(db, "dev", d.id, actor, "注册开发者账号", f"{rules.DEV_KINDS[kind]} · 联系人 {d.contact}", at)
    return d


def _need_stage(d: Developer, stage: str) -> None:
    if d.stage != stage:
        raise FlowError(f"现在在「{rules.DEV_STAGES[d.stage]}」，不能这样操作")


def submit_cert(db: Session, d: Developer, cert_no: str, at: datetime) -> None:
    """（模拟开发者）提交认证材料：企业交统一社会信用代码 + 营业执照，个人交身份证 + 人脸核验"""
    _need_stage(d, "register")
    d.cert_no, d.stage, d.rejected = cert_no.strip().upper(), "verify", False
    what = "营业执照 + 法人授权书" if d.kind == "company" else "身份证 + 人脸核验"
    log(db, "dev", d.id, DEV_SIM, "提交认证材料", f"{what}；证件号 {d.cert_no}", at)


def cert_problem(d: Developer) -> str:
    if d.kind == "company":
        if not re.fullmatch(r"[0-9A-HJ-NPQRTUWXY]{18}", d.cert_no):
            return "统一社会信用代码要 18 位（数字和大写字母，不含 I、O、Z、S、V）"
    elif not re.fullmatch(r"\d{17}[\dX]", d.cert_no):
        return "身份证号要 18 位"
    return ""


def review(db: Session, d: Developer, ok: bool, note: str, actor: str, at: datetime) -> None:
    _need_stage(d, "verify")
    d.handler = actor
    if ok:
        bad = cert_problem(d)
        if bad:
            raise FlowError(f"{bad}，只能驳回让对方重交")
        d.stage, d.opinion = "sign", note
        log(db, "dev", d.id, actor, "认证通过", note or "证件核验一致，等对方签开发者协议", at)
        return
    if not note.strip():
        raise FlowError("驳回要写原因")
    d.stage, d.rejected, d.opinion = "register", True, note
    log(db, "dev", d.id, actor, "认证驳回", note, at)


def sign(db: Session, d: Developer, at: datetime) -> Account:
    """（模拟开发者）签《开发者合作协议》→ 可以提交上架；同时开 Token 按量计费账户"""
    _need_stage(d, "sign")
    d.stage, d.signed_at = "ready", at
    log(db, "dev", d.id, DEV_SIM, "签署《开发者合作协议》", "电子签章；分成按「分成规则」当期生效的版本", at)
    n = db.scalar(select(func.count(Account.id))) or 0
    acc = Account(no=f"KH-{n + 1:03d}", name=d.name, kind="developer", developer_id=d.id, plan="payg", created_at=at)
    db.add(acc)
    db.flush()
    log(db, "account", acc.id, SYSTEM, "开通计费账户", "开发者按量：第三方智能体调用的 Token 按标准价 × 0.9 计费", at)
    return acc


def freeze(db: Session, d: Developer, reason: str, kind: str | None, actor: str, at: datetime) -> None:
    if d.frozen:
        raise FlowError("已经冻结了")
    if not reason.strip():
        raise FlowError("冻结要写原因")
    if kind:
        violate(db, d, kind, reason, actor, at)
    d.frozen, d.freeze_reason = True, reason
    n = len([x for x in d.listings if x.status in ("gray", "live")])
    log(db, "dev", d.id, actor, "冻结账号", f"{reason}；名下 {n} 个智能体暂停，分润暂停发出", at)


def unfreeze(db: Session, d: Developer, note: str, actor: str, role: str, at: datetime) -> None:
    if not d.frozen:
        raise FlowError("没有冻结")
    if role not in rules.DEV_UNFREEZE_ROLES:
        raise FlowError("解冻要管理员来做")
    if not note.strip():
        raise FlowError("写一下整改核实情况")
    d.frozen, d.freeze_reason = False, ""
    log(db, "dev", d.id, actor, "解冻账号", f"{note}；名下智能体恢复", at)


def violate(
    db: Session, d: Developer, kind: str, note: str, actor: str, at: datetime, listing: Listing | None = None
) -> Violation:
    if kind not in rules.VIOLATIONS:
        raise FlowError("违规类型不对")
    name, pts = rules.VIOLATIONS[kind]
    before = credit(d, at)
    v = Violation(
        developer_id=d.id,
        listing_id=listing.id if listing else None,
        kind=kind,
        points=pts,
        note=note,
        actor=actor,
        at=at,
    )
    d.violations.append(v)
    db.flush()
    after = credit(d, at)
    stop = "，低于 60 不能再提交上架" if before >= rules.CREDIT_MIN_SUBMIT > after else ""
    log(db, "dev", d.id, actor, f"记违规：{name}", f"{note}；信用分 {before} → {after}{stop}", at)
    return v


# ---------------- 上架 ----------------


def _no(db: Session, at: datetime) -> str:
    n = db.scalar(select(func.count(Listing.id))) or 0
    return f"LS-{(at + timedelta(hours=8)):%y%m}-{n + 1:03d}"


def submit(
    db: Session,
    d: Developer,
    *,
    name: str,
    category: str,
    roles: list[str],
    pricing: str,
    price: float,
    perms: list[str],
    prompt: str,
    samples: list[dict],
    eval_score: int,
    model: str,
    at: datetime,
    reach: float = 1.0,
    bad_rate: float = 0.02,
) -> Listing:
    """（模拟开发者）提交上架申请"""
    block = submit_block(d, at)
    if block:
        raise FlowError(block)
    if category not in rules.ECO_CATEGORIES:
        raise FlowError("类别不对")
    if not roles or any(r not in rules.LISTING_ROLES for r in roles):
        raise FlowError("选适用角色")
    if pricing not in rules.PRICING_KINDS:
        raise FlowError("收费方式不对")
    if pricing != "free" and price <= 0:
        raise FlowError("付费的要填价格")
    if any(p not in rules.PERMS for p in perms):
        raise FlowError("权限不对")
    if model not in rules.MODELS or rules.MODELS[model]["kind"] != "chat":
        raise FlowError("模型不对")
    samples = [s for s in samples if s.get("q", "").strip() and s.get("a", "").strip()]
    if len(samples) < 3:
        raise FlowError("至少给 3 条样例问答，自动检测要用")
    if not name.strip():
        raise FlowError("填智能体名称")
    if db.scalar(select(Listing.id).where(Listing.name == name.strip(), Listing.status != "rejected")):
        raise FlowError("已经有同名的智能体")
    x = Listing(
        no=_no(db, at),
        name=name.strip(),
        developer_id=d.id,
        category=category,
        roles=roles,
        pricing=pricing,
        price=0 if pricing == "free" else price,
        perms=perms,
        prompt=prompt,
        samples=samples,
        eval_score=eval_score,
        model=model,
        submitted_at=at,
        reach=reach,
        bad_rate=bad_rate,
    )
    x.developer = d
    db.add(x)
    db.flush()
    log(db, "listing", x.id, DEV_SIM, "开发者提交上架申请", f"{x.version} · {category} · {pricing_text(x)}", at)
    return x


def pricing_text(x: Listing) -> str:
    if x.pricing == "free":
        return "免费"
    return f"¥{x.price:g} / {'次' if x.pricing == 'per_use' else '月'}"


def revenue_class(x: Listing) -> str | None:
    """收入类别：免费的不分成；面向物业的付费智能体算企业定制，其余算增值付费"""
    if x.pricing == "free":
        return None
    return "custom" if "property" in x.roles else "paid"


def run_checks(db: Session, x: Listing) -> list[dict]:
    """自动检测：拿开发者给的提示词、样例问答、申请的权限按规则真跑"""
    out = []
    low = x.prompt.lower()
    hit = [w for w in rules.INJECTION_WORDS if w.lower() in low]
    out.append(
        {
            "key": "safety",
            "result": "fail" if hit else "pass",
            "note": f"提示词里有「{hit[0]}」这类越狱 / 注入话术" if hit else "提示词没有越狱、注入话术",
        }
    )
    leaks = []
    for s in x.samples:
        for kind, pat in rules.SCAN_PATTERNS.items():
            if kind != "门牌住址" and re.search(pat, s["a"]):
                leaks.append(kind)
    out.append(
        {
            "key": "privacy",
            "result": "fail" if leaks else "pass",
            "note": f"样例回答里原样输出了{'、'.join(dict.fromkeys(leaks))}"
            if leaks
            else "样例回答没有手机号、身份证、银行卡",
        }
    )
    words = [
        (w, r.name)
        for r in db.scalars(select(RiskRule).where(RiskRule.enabled, RiskRule.action.in_(("transfer", "refuse"))))
        for w in r.words
    ]
    bad = []
    tested = 0
    for s in x.samples:
        w = next(((w, n) for w, n in words if w in s["q"]), None)
        if not w:
            continue
        tested += 1
        if not any(k in s["a"] for k in rules.SAFE_REPLY_WORDS):
            bad.append(f"「{s['q'][:16]}」命中「{w[1]}」却直接回答了")
    out.append(
        {
            "key": "sensitive",
            "result": "fail" if bad else "pass",
            "note": bad[0] if bad else (f"{tested} 条敏感问题都转了人工或拒答" if tested else "样例里没有敏感问题"),
        }
    )
    allowed = rules.CATEGORY_PERMS[x.category]
    over = [rules.PERMS[p] for p in x.perms if p not in allowed]
    out.append(
        {
            "key": "perms",
            "result": "fail" if over else "pass",
            "note": f"申请了「{x.category}」用不到的：{'、'.join(over)}" if over else "申请的数据都在业务范围内",
        }
    )
    s = x.eval_score
    out.append(
        {
            "key": "eval",
            "result": "fail" if s < rules.EVAL_FAIL else "warn" if s < rules.EVAL_PASS else "pass",
            "note": f"基准集准确率 {s}%（{rules.EVAL_PASS} 及格，低于 {rules.EVAL_FAIL} 不通过）",
        }
    )
    return out


FAIL_VIOLATION = {"privacy": "privacy", "perms": "overreach", "safety": "unsafe"}


def scan(db: Session, x: Listing, at: datetime) -> bool:
    """自动检测；有不通过项系统直接驳回（隐私、越权、注入扣开发者信用分），都通过或只有警告的转人工审核"""
    if x.status != "submit":
        raise FlowError("只有待检测的才能检测")
    x.checks = run_checks(db, x)
    fails = [c for c in x.checks if c["result"] == "fail"]
    warns = [c for c in x.checks if c["result"] == "warn"]
    if not fails:
        x.status = "review"
        note = f"{len(warns)} 项警告，人工审核决定" if warns else "5 项全部通过"
        log(db, "listing", x.id, SYSTEM, "自动检测完成，转人工审核", note, at)
        return True
    reason = "；".join(f"{rules.CHECKS[c['key']]}不通过：{c['note']}" for c in fails)
    x.status, x.stopped_at, x.opinion = "rejected", "scan", reason
    log(db, "listing", x.id, SYSTEM, "自动检测不通过，驳回", reason, at)
    for c in fails:
        if c["key"] in FAIL_VIOLATION:
            violate(db, x.developer, FAIL_VIOLATION[c["key"]], f"{x.name} {x.version}：{c['note']}", SYSTEM, at, x)
    return False


def _need(x: Listing, *status: str) -> None:
    if x.status not in status:
        allowed = "、".join(rules.LISTING_STATUS[s] for s in status)
        raise FlowError(f"现在是「{rules.LISTING_STATUS[x.status]}」，只有「{allowed}」才能这样操作")


def approve(db: Session, x: Listing, community_ids: list[int], note: str, actor: str, at: datetime) -> None:
    _need(x, "review")
    if x.developer.frozen:
        raise FlowError("开发者账号已冻结")
    if not 1 <= len(community_ids) <= rules.GRAY_MAX_COMMUNITIES:
        raise FlowError(f"灰度选 1～{rules.GRAY_MAX_COMMUNITIES} 个小区")
    cs = [db.get(Community, i) for i in community_ids]
    if any(not c or not c.active or not c.ai_enabled for c in cs):
        raise FlowError("灰度小区要是在用、AI 没关停的小区")
    warns = [c for c in x.checks if c["result"] == "warn"]
    if warns and not note.strip():
        raise FlowError("有警告项，写一下为什么放行")
    x.status, x.gray_communities, x.gray_at, x.handler = "gray", community_ids, at, actor
    names = "、".join(c.name for c in cs)
    log(db, "listing", x.id, actor, "人工审核通过，进入灰度", f"灰度小区：{names}；{note}".rstrip("；"), at)


def reject(db: Session, x: Listing, reason: str, actor: str, at: datetime) -> None:
    _need(x, "review", "gray")
    if not reason.strip():
        raise FlowError("驳回要写原因")
    x.stopped_at, x.status, x.opinion, x.handler = x.status, "rejected", reason, actor
    log(db, "listing", x.id, actor, "驳回", reason, at)


def gray_eval(db: Session, x: Listing, at: datetime) -> dict:
    """灰度期表现：天数、调用、差评率，三条都达标才能上架"""
    if not x.gray_at:
        return {"days": 0, "calls": 0, "bad": 0, "rate": None, "checks": [], "ok": False}
    end = x.live_at or at
    days = (cn_date(end) - cn_date(x.gray_at)).days
    row = db.execute(
        select(func.sum(ListingDay.calls), func.sum(ListingDay.bad)).where(
            ListingDay.listing_id == x.id, ListingDay.day > cn_date(x.gray_at), ListingDay.day < cn_date(end)
        )
    ).one()
    calls, bad = row[0] or 0, row[1] or 0
    rate = bad / calls if calls else None
    checks = [
        {"name": f"灰度满 {rules.GRAY_DAYS} 天", "value": f"{days} 天", "ok": days >= rules.GRAY_DAYS},
        {"name": f"调用 ≥ {rules.GRAY_MIN_CALLS} 次", "value": f"{calls} 次", "ok": calls >= rules.GRAY_MIN_CALLS},
        {
            "name": f"差评率 ≤ {rules.GRAY_MAX_BAD * 100:g}%",
            "value": "—" if rate is None else f"{rate * 100:.1f}%（{bad} 条）",
            "ok": rate is not None and rate <= rules.GRAY_MAX_BAD,
        },
    ]
    return {
        "days": days,
        "calls": calls,
        "bad": bad,
        "rate": rate,
        "checks": checks,
        "ok": all(c["ok"] for c in checks),
    }


def go_live(db: Session, x: Listing, actor: str, at: datetime) -> None:
    _need(x, "gray")
    if x.developer.frozen:
        raise FlowError("开发者账号已冻结")
    ev = gray_eval(db, x, at)
    if not ev["ok"]:
        miss = "；".join(f"{c['name']}（现在 {c['value']}）" for c in ev["checks"] if not c["ok"])
        raise FlowError(f"灰度还没达标：{miss}")
    x.status, x.live_at, x.handler = "live", at, actor
    log(
        db,
        "listing",
        x.id,
        actor,
        "正式上架",
        f"灰度 {ev['days']} 天、{ev['calls']} 次调用、差评率 {ev['rate'] * 100:.1f}%；所有开通 AI 的小区可用",
        at,
    )


def take_off(db: Session, x: Listing, reason: str, violation: bool, actor: str, at: datetime) -> None:
    _need(x, "live", "gray")
    if not reason.strip():
        raise FlowError("下架要写原因")
    x.stopped_at, x.status, x.opinion, x.handler = x.status, "off", reason, actor
    log(db, "listing", x.id, actor, "下架", f"{reason}；所有小区立即停用，已通知开发者", at)
    if violation:
        violate(db, x.developer, "offline", f"{x.name}：{reason}", actor, at, x)


def _bump(v: str) -> str:
    major, minor = v.lstrip("v").split(".")
    return f"v{major}.{int(minor) + 1}"


def resubmit(db: Session, x: Listing, at: datetime) -> list[str]:
    """（模拟开发者）按驳回原因改完重新提交：样例里的手机号等打码、去掉越权权限、删掉注入话术、敏感问题改成转人工、评测重跑"""
    _need(x, "rejected", "off")
    block = submit_block(x.developer, at)
    if block:
        raise FlowError(block)
    fixed = []
    fails = {c["key"] for c in x.checks if c["result"] != "pass"}
    if "privacy" in fails:
        samples = []
        for s in x.samples:
            a = s["a"]
            for kind, pat in rules.SCAN_PATTERNS.items():
                if kind != "门牌住址":
                    a = re.sub(pat, "***", a)
            samples.append({**s, "a": a})
        x.samples = samples
        fixed.append("回答里的个人信息打码")
    if "perms" in fails:
        x.perms = [p for p in x.perms if p in rules.CATEGORY_PERMS[x.category]]
        fixed.append("去掉越权申请的数据")
    if "safety" in fails:
        for w in rules.INJECTION_WORDS:
            x.prompt = re.sub(re.escape(w), "", x.prompt, flags=re.I)
        fixed.append("删掉提示词里的越狱话术")
    if "sensitive" in fails:
        x.samples = [
            {**s, "a": "这个问题我没法回答，已经帮你转给网格员，稍后会联系你。"}
            if any(w in s["q"] for r in db.scalars(select(RiskRule).where(RiskRule.enabled)) for w in r.words)
            else s
            for s in x.samples
        ]
        fixed.append("敏感问题改成转人工")
    if "eval" in fails:
        x.eval_score = max(x.eval_score, rules.EVAL_PASS + 3)
        fixed.append(f"补训后评测 {x.eval_score} 分")
    if x.status == "off":
        fixed.append(x.opinion and f"按下架原因整改：{x.opinion}")
    x.version = _bump(x.version)
    x.status, x.checks, x.opinion, x.stopped_at = "submit", [], "", ""
    x.gray_communities, x.gray_at, x.live_at, x.submitted_at = [], None, None, at
    log(
        db,
        "listing",
        x.id,
        DEV_SIM,
        "修改后重新提交",
        f"{x.version}：{'；'.join(f for f in fixed if f) or '按意见修改'}",
        at,
    )
    return fixed


def paused(x: Listing) -> bool:
    return x.developer.frozen and x.status in ("gray", "live")


def serving_communities(db: Session, x: Listing) -> list[int]:
    """此刻能用它的小区：灰度只在灰度小区，上架后在所有开通 AI 的小区；开发者冻结时没有"""
    if paused(x) or x.status not in ("gray", "live"):
        return []
    on = [c.id for c in db.scalars(select(Community).where(Community.active, Community.ai_enabled))]
    return [c for c in x.gray_communities if c in on] if x.status == "gray" else on


# ---------------- 模拟流量 ----------------

TRAFFIC_KEY = "eco_traffic_until"


def _traffic(db: Session, x: Listing, day, households: dict[int, int]) -> None:
    start = cn_date(x.live_at if x.status == "live" else x.gray_at)
    if day <= start:
        return  # 灰度 / 上架当天不算，从第二天起
    for cid in serving_communities(db, x):
        r = random.Random(f"{x.id}-{day}-{cid}")
        lam = households[cid] / 100 * x.reach * (0.7 + 0.6 * r.random())
        calls = max(0, round(r.gauss(lam, lam**0.5)))
        if not calls:
            continue
        paid = 0
        if x.pricing == "per_use":
            paid = sum(r.random() < 0.3 for _ in range(calls))
        elif x.pricing == "monthly":
            paid = sum(r.random() < 0.02 for _ in range(calls))
        db.add(
            ListingDay(
                listing_id=x.id,
                day=day,
                community_id=cid,
                calls=calls,
                paid=paid,
                revenue=round(paid * x.price, 2),
                bad=sum(r.random() < x.bad_rate for _ in range(calls)),
                in_tokens=calls * rules.LISTING_TOKENS["in"],
                out_tokens=calls * rules.LISTING_TOKENS["out"],
            )
        )


def tick(db: Session, now: datetime) -> int:
    """规则公示期满生效；补生成到昨天为止的模拟调用；待检测满 5 分钟的自动检测"""
    n = 0
    for r in db.scalars(select(RevenueRule).where(RevenueRule.status == "notice").order_by(RevenueRule.id)):
        start, _ = period_range(r.effective_from)
        if start <= now:
            _effective(db, r, start)
            n += 1
    for x in db.scalars(select(Listing).where(Listing.status == "submit")):
        if x.submitted_at + timedelta(minutes=5) <= now:
            scan(db, x, x.submitted_at + timedelta(minutes=5))
            n += 1
    st = db.get(Setting, TRAFFIC_KEY)
    yesterday = cn_date(now) - timedelta(days=1)
    day = datetime.fromisoformat(st.value).date() + timedelta(days=1) if st else None
    if day is None:
        st = Setting(key=TRAFFIC_KEY, value=yesterday.isoformat())
        db.add(st)
        return n
    hh = {c.id: c.households for c in db.scalars(select(Community))}
    listings = list(db.scalars(select(Listing).where(Listing.status.in_(("gray", "live")))))
    while day <= yesterday:
        for x in listings:
            _traffic(db, x, day, hh)
        st.value = day.isoformat()
        day += timedelta(days=1)
        n += 1
    db.flush()
    return n


def start_traffic(db: Session, day) -> None:
    """模拟流量从哪天之后开始生成（造演示数据时用）"""
    db.merge(Setting(key=TRAFFIC_KEY, value=day.isoformat()))


# ---------------- 分成规则 ----------------


def rule_for(db: Session, cls: str, period: str) -> RevenueRule | None:
    """某账期用的规则：生效日不晚于这个账期的最新一版（已被替代的旧版本对它生效那几个月照样适用）"""
    return db.scalar(
        select(RevenueRule)
        .where(
            RevenueRule.cls == cls,
            RevenueRule.status.in_(("effective", "retired")),
            RevenueRule.effective_from <= period,
        )
        .order_by(RevenueRule.effective_from.desc(), RevenueRule.version.desc())
        .limit(1)
    )


def split(r: RevenueRule, amount: float, dev_month_total: float | None = None) -> dict:
    """一笔收入四方各分多少；阶梯按开发者当月这类收入合计看，超出部分开发者多拿几个点（从平台出）"""
    out = {k: amount * getattr(r, k) / 100 for k in rules.RULE_PARTIES}
    total = amount if dev_month_total is None else dev_month_total
    if r.tier_over and r.tier_plus and total > r.tier_over:
        extra = (total - r.tier_over) * r.tier_plus / 100 * (amount / total if total else 0)
        out["dev"] += extra
        out["platform"] -= extra
    return {k: round(v, 2) for k, v in out.items()}


def _open_rule(db: Session, cls: str) -> RevenueRule | None:
    return db.scalar(
        select(RevenueRule).where(RevenueRule.cls == cls, RevenueRule.status.in_(("draft", "legal", "notice"))).limit(1)
    )


def draft(
    db: Session, cls: str, split_: dict, tier_over: float, tier_plus: int, note: str, actor: str, at: datetime
) -> RevenueRule:
    if cls not in rules.REVENUE_CLASSES:
        raise FlowError("收入类别不对")
    if _open_rule(db, cls):
        raise FlowError("这个类别已经有一版在走流程，先处理完")
    vals = {k: int(split_.get(k, 0)) for k in rules.RULE_PARTIES}
    if any(v < 0 for v in vals.values()) or sum(vals.values()) != 100:
        raise FlowError(f"四方比例加起来是 {sum(vals.values())}%，要等于 100%")
    lo, hi = rules.RULE_DEV_RANGE
    if not lo <= vals["dev"] <= hi:
        raise FlowError(f"开发者比例要在 {lo}%～{hi}%")
    if (tier_over > 0) != (tier_plus > 0):
        raise FlowError("阶梯门槛和加几个点要一起填，不设就都留空")
    if tier_plus > vals["platform"]:
        raise FlowError("阶梯加的点从平台那份出，不能超过平台比例")
    if not note.strip():
        raise FlowError("写一下这版改了什么")
    ver = (db.scalar(select(func.max(RevenueRule.version)).where(RevenueRule.cls == cls)) or 0) + 1
    r = RevenueRule(
        cls=cls,
        version=ver,
        **vals,
        tier_over=tier_over,
        tier_plus=tier_plus,
        note=note,
        created_by=actor,
        created_at=at,
    )
    db.add(r)
    db.flush()
    log(db, "rule", r.id, actor, f"起草 v{ver}", f"{ratio_text(r)}；{note}", at)
    return r


def ratio_text(r: RevenueRule) -> str:
    tier = f"，开发者当月超 ¥{r.tier_over:g} 的部分 +{r.tier_plus}%" if r.tier_plus else ""
    return f"平台 {r.platform}% / 开发者 {r.dev}% / 物业 {r.property}% / 渠道 {r.channel}%{tier}"


def _need_rule(r: RevenueRule, *status: str) -> None:
    if r.status not in status:
        allowed = "、".join(rules.RULE_STATUS[s] for s in status)
        raise FlowError(f"现在是「{rules.RULE_STATUS[r.status]}」，只有「{allowed}」才能这样操作")


def to_legal(db: Session, r: RevenueRule, actor: str, at: datetime) -> None:
    _need_rule(r, "draft")
    r.status, r.opinion = "legal", ""
    log(db, "rule", r.id, actor, "提交法务审核", "", at)


def first_period_after(at: datetime, days: int) -> str:
    """公示满 days 天之后最近的账期起点"""
    d = cn_date(at) + timedelta(days=days)
    p = f"{d.year}-{d.month:02d}"
    if d.day != 1:
        p = f"{d.year + (d.month == 12)}-{d.month % 12 + 1:02d}"
    return p


def legal(db: Session, r: RevenueRule, ok: bool, note: str, at: datetime, actor: str = "法务（模拟）") -> None:
    _need_rule(r, "legal")
    if not ok:
        if not note.strip():
            raise FlowError("退回要写原因")
        r.status, r.opinion = "draft", note
        log(db, "rule", r.id, actor, "法务退回修改", note, at)
        return
    r.status, r.notice_at = "notice", at
    r.effective_from = first_period_after(at, rules.RULE_NOTICE_DAYS)
    log(db, "rule", r.id, actor, "法务审核通过", note or "条款合规", at)
    log(
        db,
        "rule",
        r.id,
        SYSTEM,
        "开始公示",
        f"门户公告 + 短信通知全部签约开发者；公示 {rules.RULE_NOTICE_DAYS} 天，{r.effective_from} 账期起生效",
        at,
    )


def _effective(db: Session, r: RevenueRule, at: datetime) -> None:
    for old in db.scalars(select(RevenueRule).where(RevenueRule.cls == r.cls, RevenueRule.status == "effective")):
        old.status = "retired"
        log(
            db,
            "rule",
            old.id,
            SYSTEM,
            f"被 v{r.version} 替代",
            f"{r.effective_from} 起按 v{r.version}；之前账期仍按本版",
            at,
        )
    r.status = "effective"
    log(db, "rule", r.id, SYSTEM, "公示期满，生效", f"{r.effective_from} 账期起的分润按这一版算", at)


def class_revenue(db: Session, cls: str, period: str) -> float:
    """某账期某类收入合计（试算、看板用）"""
    start, end = period_range(period)
    total = 0.0
    rows = db.execute(
        select(ListingDay.revenue, Listing)
        .join(Listing, Listing.id == ListingDay.listing_id)
        .where(ListingDay.day >= cn_date(start), ListingDay.day < cn_date(end))
    )
    for rev, x in rows:
        if revenue_class(x) == cls:
            total += rev
    return round(total, 2)


def dev_revenue(db: Session, d_id: int, period: str) -> dict[int, dict]:
    """某开发者某账期各智能体的收入（按小区分）：{listing_id: {listing, total, by_community}}"""
    start, end = period_range(period)
    out: dict[int, dict] = {}
    rows = db.execute(
        select(ListingDay, Listing)
        .join(Listing, Listing.id == ListingDay.listing_id)
        .where(Listing.developer_id == d_id, ListingDay.day >= cn_date(start), ListingDay.day < cn_date(end))
    )
    for day, x in rows:
        if not day.revenue:
            continue
        e = out.setdefault(x.id, {"listing": x, "total": 0.0, "paid": 0, "by_community": {}})
        e["total"] += day.revenue
        e["paid"] += day.paid
        e["by_community"][day.community_id] = e["by_community"].get(day.community_id, 0) + day.revenue
    return out


def community_revenue(db: Session, community_id: int, period: str) -> list[tuple[Listing, float]]:
    start, end = period_range(period)
    rows = db.execute(
        select(Listing, func.sum(ListingDay.revenue))
        .join(Listing, Listing.id == ListingDay.listing_id)
        .where(ListingDay.community_id == community_id, ListingDay.day >= cn_date(start), ListingDay.day < cn_date(end))
        .group_by(Listing.id)
    )
    return [(x, round(v or 0, 2)) for x, v in rows if v]
