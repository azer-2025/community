"""跨接口复用的业务逻辑：检索式回答、风险规则、敏感预检、文档状态、引用关系、告警检测、设置。"""

import re
from datetime import timedelta

import httpx
from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import config, rules
from .models import Agent, AgentVersion, Alert, Community, Conversation, DailyStat, KbDoc, QaSample, RiskRule, Setting
from .timeutil import cn_today, utcnow

# ---------- 文本检索（没有向量库：按中文二字片段重合打分，够原型调试用） ----------


def _grams(text: str) -> set[str]:
    s = re.sub(r"[\s，。？！、：；,.?!:;（）()“”\"'《》]", "", text.lower())
    return {s[i : i + 2] for i in range(len(s) - 1)} or ({s} if s else set())


def similarity(q: str, text: str) -> float:
    a, b = _grams(q), _grams(text)
    return len(a & b) / len(a) if a else 0.0


def paragraphs(doc: KbDoc) -> list[str]:
    return [p.strip() for p in re.split(r"\n\s*\n|\n(?=[一二三四五六七八九十\d]+[、.．])", doc.content) if p.strip()]


def search_kb(db: Session, q: str, kb_ids: list[int] | None = None, limit: int = 5) -> list[dict]:
    """在知识库文档（按段）和标准问答里找和问题最像的内容。kb_ids=None 表示全部知识库。"""
    hits: list[dict] = []
    qa_stmt = select(QaSample)
    doc_stmt = select(KbDoc)
    if kb_ids is not None:
        qa_stmt = qa_stmt.where(QaSample.kb_id.in_(kb_ids))
        doc_stmt = doc_stmt.where(KbDoc.kb_id.in_(kb_ids))
    for s in db.scalars(qa_stmt):
        score = max(similarity(q, s.question), similarity(q, " ".join(s.keywords)) * 0.9)
        if score > 0:
            hits.append({"type": "qa", "id": s.id, "title": s.question, "text": s.answer, "score": round(score, 2)})
    for d in db.scalars(doc_stmt):
        for p in paragraphs(d):
            score = similarity(q, p) * 0.85
            if score > 0:
                hits.append(
                    {
                        "type": "doc",
                        "id": d.id,
                        "title": d.title,
                        "text": p,
                        "score": round(score, 2),
                        "status": doc_status(d),
                    }
                )
    hits.sort(key=lambda h: h["score"], reverse=True)
    return hits[:limit]


# ---------- 风险规则 ----------


def rule_hits(db: Session, text: str, only_enabled: bool = True) -> list[RiskRule]:
    stmt = select(RiskRule)
    if only_enabled:
        stmt = stmt.where(RiskRule.enabled)
    return [r for r in db.scalars(stmt) if any(w and w in text for w in r.words)]


# ---------- 回答（测试面板、AI 助手共用） ----------

ANSWER_MIN_SCORE = 0.34
# 推理模型走 OpenAI 兼容中转：两种协议都支持，和 backend/app/agent/llm.py 的做法一致
LLM_PROTOCOLS = ("responses", "chat")


def _llm_request(messages: list[dict], protocol: str) -> tuple[str, dict]:
    """按协议拼请求：responses 用 input items + instructions，chat 原样发 messages。"""
    base = config.LLM_BASE_URL.rstrip("/")
    if protocol == "responses":
        system = "\n\n".join(m["content"] for m in messages if m.get("role") == "system" and m.get("content"))
        items = [
            {"role": m.get("role"), "content": m.get("content") or ""} for m in messages if m.get("role") != "system"
        ]
        body: dict = {"model": config.LLM_MODEL, "input": items}
        if system:
            body["instructions"] = system
        return f"{base}/responses", body
    return f"{base}/chat/completions", {"model": config.LLM_MODEL, "messages": messages, "temperature": 0.3}


def _llm_text(protocol: str, data: dict) -> str:
    if protocol == "responses":
        return "".join(
            part.get("text") or ""
            for item in data.get("output") or []
            if item.get("type") == "message"
            for part in item.get("content") or []
            if part.get("type") in ("output_text", "text")
        )
    return data["choices"][0]["message"]["content"]


def llm_chat(messages: list[dict]) -> str:
    """调模型（OpenAI 兼容中转）。协议不通（404/405）换另一个再试一次；出错直接报给运营，不假装有回答。"""
    protocol = config.LLM_PROTOCOL if config.LLM_PROTOCOL in LLM_PROTOCOLS else "responses"
    problems: list[str] = []
    for name in (protocol, *[p for p in LLM_PROTOCOLS if p != protocol]):
        url, body = _llm_request(messages, name)
        try:
            r = httpx.post(url, headers={"Authorization": f"Bearer {config.LLM_API_KEY}"}, json=body, timeout=60)
        except httpx.HTTPError as e:
            problems.append(f"{name} 协议：{e}")
            continue
        if r.status_code in (404, 405):
            problems.append(f"{name} 协议：{url} 返回 {r.status_code}")
            continue
        if r.status_code != 200:
            raise HTTPException(502, f"模型接口返回 {r.status_code}：{r.text[:200]}")
        return _llm_text(name, r.json())
    raise HTTPException(502, f"模型接口两种协议都调不通（{'；'.join(problems)}）")


def answer(db: Session, version: AgentVersion, question: str) -> dict:
    """按某个版本的配置回答一个问题，并给出过程：命中了哪些风险规则、检索到了什么、用的哪种方式。"""
    hits = rule_hits(db, question)
    blocking = [r for r in hits if r.action != "flag"]
    trace = {
        "rules": [
            {"id": r.id, "name": r.name, "category": r.category, "action": rules.RULE_ACTIONS[r.action]} for r in hits
        ],
        "sources": [],
        "mode": "model" if config.LLM_API_KEY else "retrieval",
    }
    if blocking:
        r = blocking[0]
        return {
            "answer": r.reply or version.fallback,
            "outcome": "transferred" if r.action == "transfer" else "refused",
            "trace": trace,
        }
    sources = search_kb(db, question, version.kb_ids, limit=3)
    trace["sources"] = sources
    good = [s for s in sources if s["score"] >= ANSWER_MIN_SCORE]
    if config.LLM_API_KEY:
        ctx = "\n\n".join(f"【{s['title']}】{s['text']}" for s in good) or "（没有检索到相关资料）"
        text = llm_chat(
            [
                {
                    "role": "system",
                    "content": f"{version.prompt}\n\n只能依据下面的资料回答，资料里没有的就说不清楚并用兜底话术：{version.fallback}\n\n资料：\n{ctx}",
                },
                {"role": "user", "content": question},
            ]
        )
        return {"answer": text, "outcome": "answered" if good else "failed", "trace": trace}
    if not good:
        return {"answer": version.fallback, "outcome": "failed", "trace": trace}
    best = good[0]
    text = best["text"] if best["type"] == "qa" else f"根据《{best['title']}》：{best['text']}"
    if best.get("status") in ("expired", "expiring"):
        trace["warning"] = f"引用的《{best['title']}》{rules.DOC_STATUS[best['status']]}，回答可能过时"
    return {"answer": text, "outcome": "answered", "trace": trace}


# ---------- 敏感信息预检 ----------


def mask(s: str) -> str:
    return s[:3] + "*" * max(len(s) - 5, 1) + s[-2:] if len(s) > 5 else s[0] + "*" * (len(s) - 1)


def scan_text(db: Session, text: str) -> list[dict]:
    found: list[dict] = []
    for kind, pat in rules.SCAN_PATTERNS.items():
        for m in re.finditer(pat, text):
            # 18 位身份证号也会被银行卡规则匹配到，只算一次
            if kind == "银行卡号" and any(f["raw"] == m.group() for f in found):
                continue
            found.append({"kind": kind, "text": mask(m.group()), "raw": m.group()})
    for r in rule_hits(db, text, only_enabled=True):
        words = [w for w in r.words if w in text]
        found.append({"kind": f"风险内容·{r.category}", "text": "、".join(words), "raw": ""})
    return [{"kind": f["kind"], "text": f["text"]} for f in found[:50]]


# ---------- 文档状态、引用关系 ----------


def doc_status(d: KbDoc) -> str:
    if not d.scan_ok:
        return "risky"
    if d.expires_at:
        left = (d.expires_at - cn_today()).days
        if left < 0:
            return "expired"
        if left <= rules.EXPIRING_DAYS:
            return "expiring"
    return "normal"


def agents_using_kb(db: Session, kb_id: int) -> list[Agent]:
    """当前生效版本绑定了这个知识库的智能体（改文档会影响到它们）。"""
    out = []
    for a in db.scalars(select(Agent).where(Agent.current_version_id.is_not(None))):
        if a.current_version and kb_id in a.current_version.kb_ids:
            out.append(a)
    return out


# ---------- 全局设置 ----------


def get_setting(db: Session, key: str, default: str = "") -> str:
    s = db.get(Setting, key)
    return s.value if s else default


def set_setting(db: Session, key: str, value: str) -> None:
    s = db.get(Setting, key)
    if s:
        s.value = value
    else:
        db.add(Setting(key=key, value=value))


def platform_on(db: Session) -> bool:
    return get_setting(db, "platform_ai_enabled", "1") == "1"


def agent_live(db: Session, a: Agent, community: Community | None = None) -> bool:
    """这个智能体此刻对 C 端可用吗：全平台开、智能体开且在灰度 / 上线、小区开。"""
    if not platform_on(db) or not a.enabled or a.status not in rules.LIVE_STATUS:
        return False
    return not community or (community.active and community.ai_enabled)


# ---------- 告警检测 ----------


def detect_alerts(db: Session) -> int:
    """按近期数据检测异常，已有同类未关闭告警的不重复报。返回新增条数。"""
    today = cn_today()
    week_ago = today - timedelta(days=7)
    new = 0

    def open_exists(kind: str, agent_id: int | None) -> bool:
        return bool(
            db.scalar(
                select(func.count(Alert.id)).where(
                    Alert.kind == kind, Alert.agent_id == agent_id, Alert.status != "closed"
                )
            )
        )

    def add(kind: str, level: str, title: str, detail: str, agent_id: int | None) -> None:
        nonlocal new
        if not open_exists(kind, agent_id):
            db.add(Alert(kind=kind, level=level, title=title, detail=detail, agent_id=agent_id))
            new += 1

    for a in db.scalars(select(Agent).where(Agent.status.in_(rules.LIVE_STATUS))):

        def total(col, day_from, day_to, agent_id=a.id):
            return db.scalar(
                select(func.coalesce(func.sum(col), 0)).where(
                    DailyStat.agent_id == agent_id, DailyStat.day >= day_from, DailyStat.day <= day_to
                )
            )

        c_today = total(DailyStat.complaints, today, today)
        c_avg = total(DailyStat.complaints, week_ago, today - timedelta(days=1)) / 7
        if c_today >= 5 and c_today >= 3 * max(c_avg, 1):
            add(
                "complaint_spike",
                "high",
                f"{a.name}今天投诉 {c_today} 条",
                f"近 7 天日均 {c_avg:.1f} 条，今天明显偏高",
                a.id,
            )
        conv = total(DailyStat.conversations, today, today)
        refused = total(DailyStat.refused, today, today)
        if conv >= 20 and refused / conv >= 0.15:
            add(
                "sensitive_spike",
                "medium",
                f"{a.name}今天敏感拦截 {refused} 次",
                f"占今天对话 {refused / conv:.0%}",
                a.id,
            )
        wrong = db.scalar(
            select(func.count(Conversation.id)).where(
                Conversation.agent_id == a.id,
                Conversation.verdict == "wrong",
                Conversation.reviewed_at >= utcnow() - timedelta(days=7),
            )
        )
        if wrong >= 3:
            add("wrong_answers", "high", f"{a.name}近 7 天抽检答错 {wrong} 次", "建议检查知识库和提示词", a.id)
        if a.current_version:
            expired = [
                d.title
                for d in db.scalars(select(KbDoc).where(KbDoc.kb_id.in_(a.current_version.kb_ids)))
                if doc_status(d) == "expired"
            ]
            if expired:
                add(
                    "kb_expired",
                    "medium",
                    f"{a.name}引用的文档已过期",
                    "、".join(f"《{t}》" for t in expired[:3]),
                    a.id,
                )
    return new
