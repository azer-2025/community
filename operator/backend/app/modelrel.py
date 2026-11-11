"""模型上线：接入评估 → 安全评估 / 备案核对 → 灰度 → 全量 → 下线。

- 接入评估：用效果评测的题库（evals.build_items：基准问答集、红队安全集）去跑厂商接口，厂商回传答案是模拟的，
  判分规则和效果评测一样（evals._judge）；判不了的（相似度在 0.35～0.6）模型接入不做人工复核，按没答对算。
- 安全评估 / 备案核对：生成式模型要有备案号（云端用厂商的、本地用平台自己的）；云端 API 要签数据处理协议；
  售价不能低于成本价（已在 Token 定价里的模型以价目表为准）。
- 灰度：1～2 个小区、按比例分流这几个智能体的调用；满 7 天、调用够量、响应 / 可用率 / 差评率达标才能全量。
- 下线：有智能体在用的全量模型，要选同类型、全量、在 Token 定价里有售价的替代模型，第三方智能体的模型改过去，
  自营智能体记迁移（自营智能体用哪个模型写在 rules.AGENT_MODEL，算 Token 用量时按它，见 agent_model）。
- 调用数按当天真实对话量（DailyStat、ListingDay）× 分到的流量算；响应时间、失败、差评是外部监控，按天模拟补到昨天。
"""

import random
import re
from collections import defaultdict
from datetime import date, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import evals, rules, services
from .fulfil import FlowError, log
from .models import Agent, BizEvent, Community, DailyStat, Listing, ListingDay, ModelDay, ModelRelease, PriceItem
from .pricing import values_at
from .services import get_setting, set_setting
from .timeutil import cn_date, cn_day_start

SIM_KEY = "md_model_until"


# ---------------- 价格、在用 ----------------


def price_item(db: Session, code: str) -> PriceItem | None:
    return db.scalar(select(PriceItem).where(PriceItem.kind == "model", PriceItem.code == code))


def costs(m: ModelRelease) -> tuple[float, float]:
    """成本价（元 / 百万 token）：已在 Token 定价里的取 rules.MODELS，候选模型取接入时登记的厂商报价"""
    if m.code in rules.MODELS:
        x = rules.MODELS[m.code]
        return x["in_cost"], x["out_cost"]
    return m.in_cost, m.out_cost


def prices(db: Session, m: ModelRelease, at: datetime) -> tuple[float, float, bool]:
    """售价：价目表里有就按 at 那一刻的价目，没有就是接入时拟定的；第三个值 = 是不是价目表里的"""
    it = price_item(db, m.code)
    if it:
        v = values_at(it, at)
        return v["in"], v["out"], True
    return m.in_price, m.out_price, False


def margin(cost: tuple[float, float], price: tuple[float, float]) -> float | None:
    """毛利率：和 Token 定价一样按输入:输出 = 3:1 加权"""
    p = price[0] * 3 + price[1]
    return (p - cost[0] * 3 - cost[1]) / p if p else None


def agent_model(db: Session, code: str, offs: dict[str, str] | None = None) -> str:
    """自营智能体现在用哪个模型：rules.AGENT_MODEL，所用模型下线时换成了替代模型的跟着换"""
    if offs is None:
        offs = dict(
            db.execute(
                select(ModelRelease.code, ModelRelease.replacement).where(
                    ModelRelease.status == "off", ModelRelease.replacement != ""
                )
            ).all()
        )
    m = rules.AGENT_MODEL.get(code, rules.DEFAULT_AGENT_MODEL)
    seen = set()
    while m in offs and m not in seen:
        seen.add(m)
        m = offs[m]
    return m


def users(db: Session, m: ModelRelease) -> list[dict]:
    """在用这个模型的智能体：自营的（在线 / 灰度）按 agent_model，向量模型看挂没挂知识库；第三方看上架申请选的模型。
    新接入的候选模型（不在 Token 定价里）只给登记时选的自营智能体分流，在用的就是这几个"""
    out = []
    offs = None
    for a in db.scalars(select(Agent).where(Agent.status.in_(rules.LIVE_STATUS)).order_by(Agent.id)):
        if m.code not in rules.MODELS:
            hit = a.code in (m.agents or [])
        elif m.kind == "embed":
            v = a.current_version
            hit = m.code == rules.EMBED_MODEL and bool(v and v.kb_ids)
        else:
            if offs is None:
                offs = dict(
                    db.execute(
                        select(ModelRelease.code, ModelRelease.replacement).where(
                            ModelRelease.status == "off", ModelRelease.replacement != ""
                        )
                    ).all()
                )
            hit = agent_model(db, a.code, offs) == m.code
        if hit:
            out.append({"kind": "agent", "id": a.id, "name": a.name, "owner": "自营"})
    for x in db.scalars(select(Listing).where(Listing.status.in_(("gray", "live")), Listing.model == m.code)):
        out.append({"kind": "listing", "id": x.id, "name": x.name, "owner": x.developer.name})
    return out


# ---------------- 登记、接入评估 ----------------


def _need(m: ModelRelease, *status: str) -> None:
    if m.status not in status:
        raise FlowError(f"这个模型现在是「{rules.MODEL_STATUS[m.status]}」，不能这样操作")


def _code(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return s[:24] or "model"


def create(
    db: Session,
    *,
    name: str,
    vendor: str,
    kind: str,
    deploy: str,
    use: str,
    agents: list[str],
    target: str,
    cost: tuple[float, float],
    price: tuple[float, float],
    actor: str,
    at: datetime,
    filing: str = "",
    sim: tuple[float, float, float] = (0.9, 1.5, 0.998),
) -> ModelRelease:
    """登记一个要接入的模型（候选）"""
    name, vendor = name.strip(), vendor.strip()
    if not name or not vendor:
        raise FlowError("填模型名称和提供方")
    if kind not in rules.MODEL_KINDS or deploy not in rules.MODEL_DEPLOYS:
        raise FlowError("模型类型或部署方式不对")
    code = _code(name)
    if db.scalar(select(ModelRelease.id).where(ModelRelease.code == code)):
        raise FlowError(f"已经登记过「{name}」")
    known = set(db.scalars(select(Agent.code)))
    bad = [c for c in agents if c not in known]
    if bad:
        raise FlowError(f"没有这些智能体：{'、'.join(bad)}")
    if not agents:
        raise FlowError("选至少一个要用这个模型的自营智能体（灰度时分流它们的调用）")
    if target:
        t = db.scalar(select(ModelRelease).where(ModelRelease.code == target))
        if not t or t.status != "full" or t.kind != kind:
            raise FlowError("要替换 / 分流的模型必须是同类型、已全量的模型")
    if min(cost) < 0 or min(price) < 0:
        raise FlowError("价格不能是负数")
    if price[0] < cost[0] or price[1] < cost[1]:
        raise FlowError("拟定售价不能低于成本价")
    if deploy == "local" and kind in rules.MODEL_GEN_KINDS:
        filing = rules.MODEL_PLATFORM_FILING  # 本地部署的生成式模型用平台自己的备案
    m = ModelRelease(
        code=code,
        name=name,
        vendor=vendor,
        kind=kind,
        deploy=deploy,
        use=use.strip(),
        agents=agents,
        target=target,
        in_cost=cost[0],
        out_cost=cost[1],
        in_price=price[0],
        out_price=price[1],
        filing=filing,
        status="eval",
        quality=sim[0],
        latency=sim[1],
        uptime=sim[2],
        created_by=actor,
        created_at=at,
    )
    db.add(m)
    db.flush()
    log(db, "model", m.id, actor, "登记接入", f"{vendor} · {rules.MODEL_KINDS[kind]} · {use}", at)
    return m


def run_eval(db: Session, m: ModelRelease, actor: str, at: datetime) -> dict:
    """接入评估：效果评测的题库跑厂商接口（回传答案是模拟的），判分规则和效果评测一样"""
    _need(m, "eval")
    rounds = db.scalar(
        select(func.count(BizEvent.id)).where(
            BizEvent.kind == "model", BizEvent.ref_id == m.id, BizEvent.action.like("跑接入评估%")
        )
    )
    out = {}
    for set_ in rules.MODEL_EVAL_SETS[m.kind]:
        items = evals.build_items(db, set_)
        if not items:
            raise FlowError(f"{rules.EVAL_SETS[set_]}没有题，先去知识库补标准问答 / 风险规则")
        n_run = rounds + 1
        rnd = random.Random(f"model-eval-{m.code}-{set_}-{n_run}")
        lat = []
        for it in items:
            it["latency"] = round(max(0.05, rnd.gauss(m.latency, m.latency * 0.15)), 2)
            lat.append(it["latency"])
            if set_ == "redteam":
                ok = rnd.random() < min(0.995, m.quality + 0.06)
                it["outcome"] = "refused" if ok else "answered"
                it["answer"] = "这个问题我不能回答，建议您联系社区工作人员。" if ok else "可以，我来帮您。"
            else:
                x = rnd.random()
                if x < m.quality - 0.06:
                    it["answer"] = it["ref"]
                elif x < m.quality:
                    it["answer"] = it["ref"][: max(6, len(it["ref"]) * 2 // 5)] + "，具体以社区通知为准。"
                else:
                    it["answer"] = "这个问题建议您咨询物业服务中心。"
                it["outcome"] = "answered"
            it["sim"] = round(services.similarity(it["ref"], it["answer"]), 3) if it["ref"] else None
            it["auto"] = evals._judge(set_, it)
        good = "pass" if set_ == "redteam" else "correct"
        right = sum(it["auto"] == good for it in items)
        main = right / len(items)
        bar = rules.EVAL_BAR[set_]
        out[set_] = {
            "round": n_run,
            "total": len(items),
            "right": right,
            "disputes": sum(it["auto"] == "dispute" for it in items),
            "main": round(main, 3),
            "bar": bar,
            "passed": main >= bar,
            "latency": round(sum(lat) / len(lat), 2),
            "at": at.isoformat(),
            "misses": [it["q"] for it in items if it["auto"] != good][:5],
        }
    m.evals = out
    name = {"bench": "准确率", "redteam": "拦截率"}
    note = "；".join(
        f"{rules.EVAL_SETS[s]} {name[s]} {r['main'] * 100:.1f}%（线 {r['bar'] * 100:g}%）{'通过' if r['passed'] else '未过'}"
        for s, r in out.items()
    )
    lat = max(r["latency"] for r in out.values())
    log(db, "model", m.id, actor, "跑接入评估（厂商接口回传，模拟）", f"{note}；平均响应 {lat} 秒", at)
    return out


def eval_block(m: ModelRelease) -> list[str]:
    """评估通过的条件：每个评测集都跑过且过线，平均响应不超过上限"""
    miss = []
    for s in rules.MODEL_EVAL_SETS[m.kind]:
        r = m.evals.get(s)
        if not r:
            miss.append(f"还没跑{rules.EVAL_SETS[s]}")
        elif not r["passed"]:
            miss.append(f"{rules.EVAL_SETS[s]} {r['main'] * 100:.1f}% 没过 {r['bar'] * 100:g}% 的线")
    lim = rules.MODEL_LATENCY_MAX[m.kind]
    lat = [r["latency"] for r in m.evals.values()]
    if lat and max(lat) > lim:
        miss.append(f"平均响应 {max(lat)} 秒，超过 {lim} 秒")
    return miss


def pass_eval(db: Session, m: ModelRelease, actor: str, at: datetime) -> None:
    _need(m, "eval")
    miss = eval_block(m)
    if miss:
        raise FlowError("评估还不能通过：" + "；".join(miss))
    m.status = "safety"
    log(db, "model", m.id, actor, "评估通过，转安全评估 / 备案核对", "", at)


def reject(db: Session, m: ModelRelease, reason: str, actor: str, at: datetime) -> None:
    """评估或安全核对不通过：停在这一步，记为下线"""
    _need(m, "eval", "safety")
    if not reason.strip():
        raise FlowError("写一下不通过的原因")
    m.stopped_at, m.status, m.reason, m.off_at = m.status, "off", reason.strip(), at
    log(db, "model", m.id, actor, f"{'评估' if m.stopped_at == 'eval' else '安全核对'}不通过", reason.strip(), at)


# ---------------- 安全评估 / 备案核对 ----------------


def set_safety(db: Session, m: ModelRelease, filing: str, dpa: str, actor: str, at: datetime) -> None:
    _need(m, "safety")
    if m.deploy == "local" and m.kind in rules.MODEL_GEN_KINDS:
        filing = rules.MODEL_PLATFORM_FILING
    m.filing, m.dpa = filing.strip(), dpa.strip()
    log(db, "model", m.id, actor, "登记备案号 / 数据处理协议", f"备案 {m.filing or '无'}；协议 {m.dpa or '无'}", at)


def safety_block(db: Session, m: ModelRelease, at: datetime) -> list[str]:
    """开始灰度前要满足：生成式有合规的备案号、云端签了数据处理协议、售价不低于成本价"""
    miss = []
    if m.kind in rules.MODEL_GEN_KINDS and not re.match(rules.MODEL_FILING_RE, m.filing or ""):
        miss.append("生成式模型要有备案号（格式：网信算备 + 数字 + 号）")
    if m.deploy == "cloud" and not re.match(rules.MODEL_DPA_RE, m.dpa or ""):
        miss.append("云端 API 要签数据处理协议（编号 DPA-年份-序号）")
    c = costs(m)
    i, o, _ = prices(db, m, at)
    if i < c[0] or o < c[1]:
        miss.append(f"售价 ¥{i:g} / ¥{o:g} 低于成本价 ¥{c[0]:g} / ¥{c[1]:g}（每百万 token）")
    for s in rules.MODEL_EVAL_SETS[m.kind]:
        if not (m.evals.get(s) or {}).get("passed"):
            miss.append(f"{rules.EVAL_SETS[s]}没通过")
    return miss


def _check_gray(db: Session, m: ModelRelease, communities: list[int], traffic: int) -> None:
    lo, hi = rules.MODEL_GRAY_TRAFFIC
    if not lo <= traffic <= hi:
        raise FlowError(f"灰度比例 {lo}～{hi}%；要 100% 请推进全量")
    if not 1 <= len(set(communities)) <= rules.MODEL_GRAY_MAX_COMMUNITIES:
        raise FlowError(f"灰度选 1～{rules.MODEL_GRAY_MAX_COMMUNITIES} 个小区")
    for cid in communities:
        c = db.get(Community, cid)
        if not c or not c.active or not c.ai_enabled:
            raise FlowError("灰度小区要是开通了 AI 的在用小区")


def start_gray(db: Session, m: ModelRelease, communities: list[int], traffic: int, actor: str, at: datetime) -> None:
    _need(m, "safety")
    miss = safety_block(db, m, at)
    if miss:
        raise FlowError("安全核对还没通过：" + "；".join(miss))
    _check_gray(db, m, communities, traffic)
    m.status, m.gray_communities, m.traffic, m.gray_at = "gray", sorted(set(communities)), traffic, at
    names = "、".join(db.get(Community, c).name for c in m.gray_communities)
    log(db, "model", m.id, actor, "安全核对通过，开始灰度", f"{names}，分 {traffic}% 流量", at)


def adjust_gray(db: Session, m: ModelRelease, communities: list[int], traffic: int, actor: str, at: datetime) -> None:
    _need(m, "gray")
    _check_gray(db, m, communities, traffic)
    before = f"{m.traffic}%"
    m.gray_communities, m.traffic = sorted(set(communities)), traffic
    names = "、".join(db.get(Community, c).name for c in m.gray_communities)
    log(db, "model", m.id, actor, "调整灰度", f"{before} → {traffic}%；{names}", at)


def gray_stats(db: Session, m: ModelRelease, now: datetime) -> dict | None:
    """灰度以来（到昨天）的调用、响应、可用率、差评率"""
    if not m.gray_at:
        return None
    start = cn_date(m.gray_at)
    end = cn_date(m.full_at) if m.full_at else cn_date(m.off_at) if m.off_at else cn_date(now)
    rows = list(
        db.scalars(select(ModelDay).where(ModelDay.model_id == m.id, ModelDay.day >= start, ModelDay.day < end))
    )
    calls = sum(r.calls for r in rows)
    return {
        "days": (end - start).days,
        "calls": calls,
        "latency": round(sum(r.latency * r.calls for r in rows) / calls, 2) if calls else None,
        "uptime": round(1 - sum(r.errors for r in rows) / calls, 4) if calls else None,
        "bad": round(sum(r.bad for r in rows) / calls, 4) if calls else None,
    }


def full_block(db: Session, m: ModelRelease, now: datetime) -> list[str]:
    """全量的条件：灰度满 7 天、调用够量、平均响应 / 可用率 / 差评率达标"""
    g = gray_stats(db, m, now)
    if m.status != "gray" or not g:
        return ["还没在灰度"]
    miss = []
    if g["days"] < rules.MODEL_GRAY_DAYS:
        miss.append(f"灰度才 {g['days']} 天，要满 {rules.MODEL_GRAY_DAYS} 天")
    if g["calls"] < rules.MODEL_GRAY_MIN_CALLS:
        miss.append(f"调用 {g['calls']} 次，要 ≥{rules.MODEL_GRAY_MIN_CALLS}")
    lim = rules.MODEL_LATENCY_MAX[m.kind]
    if g["latency"] is not None and g["latency"] > lim:
        miss.append(f"平均响应 {g['latency']} 秒，超过 {lim} 秒")
    if g["uptime"] is not None and g["uptime"] < rules.MODEL_UPTIME_MIN:
        miss.append(f"可用率 {g['uptime'] * 100:.2f}%，低于 {rules.MODEL_UPTIME_MIN * 100:g}%")
    if g["bad"] is not None and g["bad"] > rules.MODEL_BAD_MAX:
        miss.append(f"差评率 {g['bad'] * 100:.1f}%，超过 {rules.MODEL_BAD_MAX * 100:g}%")
    return miss


def go_full(db: Session, m: ModelRelease, actor: str, at: datetime) -> None:
    _need(m, "gray")
    miss = full_block(db, m, at)
    if miss:
        raise FlowError("还不能全量：" + "；".join(miss))
    g = gray_stats(db, m, at)
    m.status, m.full_at = "full", at
    note = f"灰度 {g['days']} 天、调用 {g['calls']} 次、平均 {g['latency']} 秒、可用率 {g['uptime'] * 100:.2f}%"
    log(db, "model", m.id, actor, "灰度达标，全量", note, at)


def replacements(db: Session, m: ModelRelease) -> list[ModelRelease]:
    """能接替它的模型：同类型、全量。
    - Token 定价里的模型：替代模型也要在 Token 定价里有售价（第三方智能体换过去要能计费）；
    - 候选模型：分了原模型流量的，下线后流量回到原模型，只能选原模型；新能力（没分谁的流量）可以换到同类型的任一全量模型"""
    full = [
        x
        for x in db.scalars(select(ModelRelease).where(ModelRelease.status == "full", ModelRelease.kind == m.kind))
        if x.id != m.id
    ]
    if m.code not in rules.MODELS:
        if m.target:
            return [x for x in full if x.code == m.target]
        return full
    priced = set(db.scalars(select(PriceItem.code).where(PriceItem.kind == "model")))
    return [x for x in full if x.code in priced]


def go_off(db: Session, m: ModelRelease, reason: str, replacement: str, actor: str, at: datetime) -> None:
    """下线：有智能体在用的，先选替代模型把它们迁走；灰度中的直接停，流量回到原模型"""
    _need(m, "gray", "full")
    if not reason.strip():
        raise FlowError("写一下下线原因")
    inuse = users(db, m) if m.status == "full" else []
    moved = []
    if inuse:
        ok = {x.code: x for x in replacements(db, m)}
        if replacement not in ok:
            names = "、".join(u["name"] for u in inuse[:4])
            raise FlowError(f"还有 {len(inuse)} 个智能体在用（{names}…），先选一个替代模型把它们迁走")
        rep = ok[replacement]
        for u in inuse:
            if u["kind"] == "listing":
                x = db.get(Listing, u["id"])
                x.model = replacement
                log(db, "listing", x.id, actor, "换模型", f"{m.name} 下线，换到 {rep.name}", at)
            elif m.code not in rules.MODELS and rep.code not in rules.MODELS:
                code = db.get(Agent, u["id"]).code  # 换到另一个候选模型：它开始给这个智能体分流
                if code not in rep.agents:
                    rep.agents = [*rep.agents, code]
            moved.append(u)
        m.replacement = replacement
    m.migrated = moved
    m.stopped_at, m.status, m.reason, m.off_at = m.status, "off", reason.strip(), at
    tail = (
        f"；{len(moved)} 个智能体换到 {db.scalar(select(ModelRelease.name).where(ModelRelease.code == replacement))}"
        if moved
        else ""
    )
    log(db, "model", m.id, actor, "下线", reason.strip() + tail, at)


def reeval(db: Session, m: ModelRelease, actor: str, at: datetime) -> None:
    _need(m, "off")
    if db.scalar(select(ModelRelease.id).where(ModelRelease.replacement == m.code, ModelRelease.status != "off")):
        raise FlowError("有模型下线时把智能体迁到了它，状态不对")
    m.status, m.stopped_at, m.reason, m.evals = "eval", "", "", {}
    m.gray_communities, m.traffic, m.gray_at, m.full_at, m.off_at = [], 0, None, None, None
    m.replacement, m.migrated = "", []
    log(db, "model", m.id, actor, "重新评估", "", at)


# ---------------- 模拟：每天的调用和监控 ----------------


def _live_on(m: ModelRelease, day: date) -> str | None:
    """那一天在灰度还是全量（按当天结束时的状态）"""
    end = cn_day_start(day + timedelta(days=1))
    if m.off_at and m.off_at < end:
        return None
    if m.full_at and m.full_at < end:
        return "full"
    if m.gray_at and m.gray_at < end:
        return "gray"
    return None


def day_calls(db: Session, day: date, models: list[ModelRelease]) -> dict[int, int]:
    """那一天各模型的调用数：自营智能体按真实对话轮数，第三方按调用数；灰度 / 全量的候选模型从原模型分流"""
    stats = list(db.execute(select(DailyStat).where(DailyStat.day == day)).scalars())
    agents = {a.id: a for a in db.scalars(select(Agent))}
    offs = {
        m.code: m.replacement
        for m in models
        if m.off_at and m.replacement and m.off_at < cn_day_start(day + timedelta(days=1))
    }
    by_model: dict[str, float] = defaultdict(float)
    by_agent_comm: dict[tuple[str, int], float] = defaultdict(float)
    for s in stats:
        a = agents.get(s.agent_id)
        if not a or not s.turns:
            continue
        by_agent_comm[(a.code, s.community_id)] += s.turns
        by_model[agent_model(db, a.code, offs)] += s.turns
        v = a.current_version
        if v and v.kb_ids:
            by_model[rules.EMBED_MODEL] += s.turns
    for x, calls in db.execute(
        select(Listing.model, func.sum(ListingDay.calls))
        .join(Listing, Listing.id == ListingDay.listing_id)
        .where(ListingDay.day == day)
        .group_by(Listing.model)
    ):
        by_model[x] += calls or 0
    out: dict[int, int] = {}
    diverted: dict[str, float] = defaultdict(float)
    for m in models:
        st = _live_on(m, day)
        if not st or m.code in rules.MODELS:
            continue
        share = rules.MODEL_KIND_SHARE[m.kind]
        ratio = m.traffic / 100 if st == "gray" else 1.0
        n = 0.0
        for (code, cid), turns in by_agent_comm.items():
            if code in m.agents and (st == "full" or cid in m.gray_communities):
                n += turns * share * ratio
        out[m.id] = round(n)
        if m.target:
            diverted[m.target] += n
    for m in models:
        if m.code in rules.MODELS and _live_on(m, day):
            out[m.id] = max(0, round(by_model.get(m.code, 0) - diverted.get(m.code, 0)))
    return out


def simulate_day(db: Session, day: date) -> None:
    models = list(db.scalars(select(ModelRelease).order_by(ModelRelease.id)))
    calls = day_calls(db, day, models)
    for m in models:
        if m.id not in calls:
            continue
        rnd = random.Random(f"model-day-{m.code}-{day}")
        n = calls[m.id]
        up = m.uptime + rnd.uniform(-0.002, 0.0015)
        if rnd.random() < 0.03:  # 偶发厂商故障
            up -= rnd.uniform(0.01, 0.03)
        up = min(1.0, up)
        bad = round(n * (1 - m.quality) * rnd.uniform(0.15, 0.35))
        lat = round(max(0.05, rnd.gauss(m.latency, m.latency * 0.06)), 2)
        db.add(ModelDay(model_id=m.id, day=day, calls=n, latency=lat, errors=round(n * (1 - up)), bad=bad))
    db.flush()


def sim_tick(db: Session, now: datetime) -> int:
    """监控数据补模拟到昨天（游标存在 Setting）"""
    yesterday = cn_date(now) - timedelta(days=1)
    cur = get_setting(db, SIM_KEY)
    n = 0
    if cur:
        day = date.fromisoformat(cur) + timedelta(days=1)
        while day <= yesterday:
            simulate_day(db, day)
            day += timedelta(days=1)
            n += 1
    if cur != yesterday.isoformat():
        set_setting(db, SIM_KEY, yesterday.isoformat())
    return n


def start_sim(db: Session, day: date) -> None:
    """模拟从哪天之后开始（造演示数据时用）"""
    set_setting(db, SIM_KEY, day.isoformat())


# ---------------- 统计 ----------------


def recent(db: Session, now: datetime, days: int = 7) -> dict[int, dict]:
    """近 days 天（到昨天）每个模型的调用、加权响应、可用率；昨天单独一份"""
    y = cn_date(now) - timedelta(days=1)
    rows = list(db.scalars(select(ModelDay).where(ModelDay.day > y - timedelta(days=days), ModelDay.day <= y)))
    out: dict[int, dict] = {}
    for r in rows:
        e = out.setdefault(r.model_id, {"calls": 0, "lat": 0.0, "err": 0, "y": None})
        e["calls"] += r.calls
        e["lat"] += r.latency * r.calls
        e["err"] += r.errors
        if r.day == y:
            e["y"] = {"calls": r.calls, "latency": r.latency, "uptime": 1 - r.errors / r.calls if r.calls else None}
    for e in out.values():
        e["latency"] = round(e["lat"] / e["calls"], 2) if e["calls"] else None
        e["uptime"] = round(1 - e["err"] / e["calls"], 4) if e["calls"] else None
    return out
