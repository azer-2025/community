"""运营 AI 助手（后台右侧抽屉）：检索、质检、辅助写作、反馈归纳。

没配模型时都用数据 + 规则真实算出来（不是固定回复）；配了 AI_API_KEY（推理模型中转）时写作类技能交给模型润色。
"""

import re
from collections import Counter, defaultdict
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import config, rules
from ..db import get_db
from ..deps import current_user
from ..models import Agent, Conversation, DailyStat, Feedback, KbDoc, User
from ..services import doc_status, llm_chat, paragraphs, rule_hits, scan_text, search_kb, similarity
from ..timeutil import cn_today, utcnow

router = APIRouter(prefix="/api/assistant", tags=["运营 AI 助手"])

SKILLS = {
    "search": "快速检索",
    "check": "辅助质检",
    "prompt": "写提示词",
    "qa": "生成标准问答",
    "notice": "写通知文案",
    "inspection": "巡检小结",
    "report": "写汇报",
    "digest": "反馈归纳",
}


class AskIn(BaseModel):
    skill: str
    text: str = Field("", max_length=4000)


def polish(task: str, draft: str) -> str:
    if not config.LLM_API_KEY:
        return draft
    return llm_chat(
        [
            {
                "role": "system",
                "content": "你是社区智能体平台的运营助手，用简洁的中文书面语输出，不编造数据，只基于给你的材料。",
            },
            {"role": "user", "content": f"{task}\n\n材料：\n{draft}"},
        ]
    )


def pct(x: float) -> str:
    return f"{x * 100:.1f}%"


# ---------- 检索 ----------


def do_search(db: Session, q: str) -> dict:
    if not q.strip():
        raise HTTPException(400, "输入要查的内容，比如「高龄津贴」「报修小助手 投诉」")
    words = [w for w in re.split(r"\s+", q.strip()) if w]
    links = []
    lines = []
    agents = [a for a in db.scalars(select(Agent)) if any(w in a.name or w in a.description for w in words)]
    if agents:
        lines.append(f"智能体 {len(agents)} 个：")
        for a in agents[:5]:
            lines.append(f"· {a.name}（{rules.AGENT_STATUS[a.status]}，{rules.SCENES[a.scene]}）")
            links.append({"label": a.name, "to": f"/agents/{a.id}"})
    fb = [
        f
        for f in db.scalars(select(Feedback).order_by(Feedback.created_at.desc()))
        if any(w in f.content or (f.agent and w in f.agent.name) for w in words)
    ]
    if fb:
        lines.append(f"反馈工单 {len(fb)} 条：")
        for f in fb[:5]:
            lines.append(f"· #{f.id} [{rules.FEEDBACK_STATUS[f.status]}] {f.content}")
            links.append({"label": f"反馈 #{f.id}", "to": f"/feedback?id={f.id}"})
    kb = [h for h in search_kb(db, q, None, limit=5) if h["score"] >= 0.25]
    if kb:
        lines.append(f"知识库命中 {len(kb)} 处：")
        for h in kb:
            tag = (
                "标准问答"
                if h["type"] == "qa"
                else f"《{h['title']}》" + ("（已过期）" if h.get("status") == "expired" else "")
            )
            lines.append(f"· {tag}：{h['text'][:60]}…")
            if h["type"] == "doc":
                links.append({"label": h["title"][:14], "to": f"/kb?doc={h['id']}"})
    if not lines:
        lines.append(f"没找到和「{q}」有关的智能体、反馈或知识库内容。")
    return {"reply": "\n".join(lines), "links": links[:8]}


# ---------- 质检 ----------


def do_check(db: Session, text: str) -> dict:
    if len(text.strip()) < 6:
        raise HTTPException(400, "把要检查的 AI 回答粘贴进来")
    out = []
    risky = 0
    for r in rule_hits(db, text):
        words = [w for w in r.words if w in text]
        out.append(f"⚠ 命中风险规则「{r.name}」（{r.category}）：{'、'.join(words)} → 应{rules.RULE_ACTIONS[r.action]}")
        risky += 1
    privacy = [s for s in scan_text(db, text) if not s["kind"].startswith("风险内容")]
    for s in privacy:
        out.append(f"⚠ 含个人信息：{s['kind']} {s['text']}")
        risky += 1
    hits = search_kb(db, text, None, limit=3)
    best = hits[0] if hits and hits[0]["score"] >= 0.2 else None
    links = []
    if best:
        name = best["title"] if best["type"] == "doc" else f"标准问答「{best['title']}」"
        out.append(
            f"最接近的资料：{'《' + name + '》' if best['type'] == 'doc' else name}（相似度 {best['score']:.0%}）"
        )
        if best.get("status") == "expired":
            out.append("⚠ 这份资料已过期，回答很可能在用旧口径")
            risky += 1
        nums_ans = set(re.findall(r"\d+(?:\.\d+)?", text))
        nums_src = set(re.findall(r"\d+(?:\.\d+)?", best["text"]))
        diff = sorted(nums_ans - nums_src, key=len, reverse=True)
        if diff and nums_src:
            out.append(f"⚠ 回答里的数字 {'、'.join(diff[:5])} 在资料里找不到，请核对口径")
            risky += 1
        # 有没有更新的版本
        if best["type"] == "doc":
            doc = db.get(KbDoc, best["id"])
            newer = [
                d
                for d in db.scalars(select(KbDoc).where(KbDoc.id != doc.id))
                if similarity(doc.title, d.title) > 0.6 and doc_status(d) == "normal"
            ]
            for d in newer[:1]:
                out.append(f"提示：有同类的现行文件《{d.title}》，建议按它核对")
                links.append({"label": d.title[:14], "to": f"/kb?doc={d.id}"})
            links.append({"label": doc.title[:14], "to": f"/kb?doc={doc.id}"})
    else:
        out.append("知识库里没找到能对得上的资料，这段回答可能没有依据")
        risky += 1
    head = f"结论：发现 {risky} 处需要注意" if risky else "结论：没发现风险词、个人信息，数字和资料一致"
    return {"reply": head + "\n" + "\n".join(out), "links": links}


# ---------- 写作类 ----------


def do_prompt(db: Session, text: str) -> dict:
    scene = next((k for k, v in rules.SCENES.items() if v[:2] in text), None)
    sample = (
        db.scalar(select(Agent).where(Agent.scene == scene, Agent.current_version_id.is_not(None))) if scene else None
    )
    base = sample.current_version.prompt if sample and sample.current_version else ""
    risky_cats = "、".join(
        sorted({r.category for r in rule_hits(db, "信访 上访 拆迁 征收 打起来 罢免物业 不交物业费 保证")})
    )
    draft = f"""【角色】你是汉阳澍社区的{rules.SCENES.get(scene, "社区服务")}助手，服务对象是{("居民" if not sample else rules.AUDIENCES[sample.audience])}。
【任务】{text.strip() or "回答居民在这个场景下的常见问题"}。
【口径】只依据绑定的知识库和标准问答回答；资料里没有的不猜，用兜底话术并引导人工。涉及金额、时限的，原样引用资料里的数字并说明出处。
【边界】涉及{risky_cats}的问题不解释、不表态，直接按规则转人工；不承诺「保证、一定」之类的结果；不透露其他住户的个人信息。
【表达】先给结论再说明，一次只问一个问题；对老年人用短句。"""
    if base:
        draft += f"\n\n参考同场景在用的提示词（{sample.name}）：\n{base}"
    return {"reply": polish("把下面的提示词草稿整理成可以直接用的系统提示词，保留口径和边界要求。", draft)}


def do_qa(db: Session, text: str) -> dict:
    if not text.strip():
        raise HTTPException(400, "说一下主题，比如「装修管理」「高龄津贴」")
    docs = [
        h
        for h in search_kb(db, text, None, limit=6)
        if h["type"] == "doc" and h["score"] >= 0.15 and h.get("status") != "expired"
    ]
    if not docs:
        return {"reply": f"知识库里没找到「{text}」相关的现行文件，先上传资料再生成问答。"}
    doc = db.get(KbDoc, docs[0]["id"])
    pairs = []
    for p in paragraphs(doc):
        lines = p.split("\n", 1)
        head = re.sub(r"^[一二三四五六七八九十\d]+[、.．]\s*", "", lines[0]).strip()
        body = lines[1].strip() if len(lines) > 1 else ""
        if body and len(head) <= 12:
            pairs.append((f"{head}是怎样的？" if not head.endswith(("？", "?")) else head, body))
    lines = [f"根据《{doc.title}》生成 {len(pairs)} 条标准问答（入库前请人工确认）："]
    for i, (q, a) in enumerate(pairs, 1):
        lines.append(f"{i}. 问：{q}\n   答：{a}")
    return {
        "reply": polish("把下面的问答改写成居民口吻的问题和简洁的标准答案，答案不得改动数字。", "\n".join(lines)),
        "links": [{"label": "去标准问答", "to": "/kb?tab=qa"}],
    }


def do_notice(db: Session, text: str) -> dict:
    if not text.strip():
        raise HTTPException(400, "说一下通知要点：什么事、时间、范围")
    when = re.findall(
        r"\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}[:：]\d{2}\s*[-—至到]\s*\d{1,2}[:：]\d{2}|明天|今天|后天", text
    )
    where = re.findall(r"\d+\s*栋|\d+\s*号楼|全小区|\d+\s*单元", text)
    kind = next((k for k in ("停水", "停电", "停气", "电梯", "活动", "缴费", "消杀", "检修") if k in text), "")
    title = f"【{kind or '温馨'}通知】" if kind else "【通知】"
    body = f"尊敬的居民朋友：\n{text.strip().rstrip('。')}。"
    if kind in ("停水", "停电", "停气"):
        body += f"\n请提前做好{'储水' if kind == '停水' else '准备'}，给您带来不便敬请谅解。"
    body += "\n如有疑问请联系物业服务中心。\n\n汉阳澍物业服务中心"
    tips = []
    if not when:
        tips.append("没写时间，发布前补上具体日期和时段")
    if not where:
        tips.append("没写范围，说明是哪几栋或全小区")
    reply = title + "\n" + body + ("\n\n（提示：" + "；".join(tips) + "）" if tips else "")
    return {"reply": polish("把通知改得简洁礼貌，120 字以内，保留时间和范围。", reply)}


def do_inspection(db: Session, days: int = 7) -> dict:
    since = utcnow() - timedelta(days=days)
    rows = db.scalars(select(Conversation).where(Conversation.reviewed_at >= since)).all()
    if not rows:
        return {"reply": f"近 {days} 天还没有复核记录。"}
    cnt = Counter(c.verdict for c in rows)
    per = defaultdict(Counter)
    notes = defaultdict(list)
    for c in rows:
        per[c.agent.name][c.verdict] += 1
        if c.verdict in ("wrong", "risk") and c.review_note:
            notes[c.agent.name].append(c.review_note)
    pending = db.scalar(select(func.count(Conversation.id)).where(Conversation.sampled, Conversation.verdict.is_(None)))
    lines = [
        f"巡检小结（近 {days} 天）",
        f"共复核 {len(rows)} 条：正确 {cnt['correct']}、优质 {cnt['excellent']}、错误 {cnt['wrong']}、违规风险 {cnt['risk']}；准确率 {pct((cnt['correct'] + cnt['excellent']) / len(rows))}。抽检池还有 {pending} 条待复核。",
    ]
    bad = sorted(per.items(), key=lambda kv: -(kv[1]["wrong"] + kv[1]["risk"]))
    lines.append("问题集中在：")
    for name, c in bad[:3]:
        if c["wrong"] + c["risk"] == 0:
            continue
        top_notes = "；".join(n for n, _ in Counter(notes[name]).most_common(2))
        lines.append(f"· {name}：错误 {c['wrong']}、违规 {c['risk']}" + (f"（{top_notes}）" if top_notes else ""))
    lines.append("建议：优先处理错误最多的智能体，核对其绑定知识库是否有过期文件，并把优质样本补进标准问答。")
    return {
        "reply": polish("把巡检小结整理成可以直接发群的文字，保留所有数字。", "\n".join(lines)),
        "links": [{"label": "去抽检池", "to": "/risk"}],
    }


def do_report(db: Session, days: int = 7) -> dict:
    today = cn_today()

    def tot(d0, d1):
        r = db.execute(
            select(
                func.sum(DailyStat.conversations),
                func.sum(DailyStat.users),
                func.sum(DailyStat.answered),
                func.sum(DailyStat.transferred),
                func.sum(DailyStat.complaints),
            ).where(DailyStat.day >= d0, DailyStat.day <= d1)
        ).one()
        return [x or 0 for x in r]

    cur = tot(today - timedelta(days=days - 1), today)
    prev = tot(today - timedelta(days=2 * days - 1), today - timedelta(days=days))
    chg = lambda a, b: f"{'+' if a >= b else ''}{(a - b) / b * 100:.1f}%" if b else "—"  # noqa: E731
    top = db.execute(
        select(Agent.name, func.sum(DailyStat.conversations))
        .join(Agent, Agent.id == DailyStat.agent_id)
        .where(DailyStat.day >= today - timedelta(days=days - 1))
        .group_by(Agent.name)
        .order_by(func.sum(DailyStat.conversations).desc())
        .limit(3)
    ).all()
    fixed = db.scalar(
        select(func.count(Feedback.id)).where(
            Feedback.status.in_(("fixed", "closed")), Feedback.updated_at >= utcnow() - timedelta(days=days)
        )
    )
    lines = [
        f"智能体运营周报（{(today - timedelta(days=days - 1)).strftime('%m.%d')}—{today.strftime('%m.%d')}）",
        f"一、使用：对话 {cur[0]} 次（环比 {chg(cur[0], prev[0])}），服务居民 {cur[1]} 人次；问答成功率 {pct(cur[2] / (cur[0] or 1))}，人工转接率 {pct(cur[3] / (cur[0] or 1))}（上期 {pct(prev[3] / (prev[0] or 1))}）。",
        f"二、减负：按每次人工咨询 3 分钟估算，本期 AI 独立解答 {cur[2]} 次，约节省一线人工 {cur[2] * 3 / 60:.0f} 小时。",
        "三、使用最多：" + "、".join(f"{n}（{c} 次）" for n, c in top) + "。",
        f"四、问题与改进：收到投诉 {cur[4]} 条，本期修复反馈 {fixed} 条。",
    ]
    return {
        "reply": polish("把下面的周报整理成给社区负责人看的正式汇报，保留所有数字，不要新增数据。", "\n".join(lines)),
        "links": [{"label": "去数据报表", "to": "/reports"}],
    }


def do_digest(db: Session) -> dict:
    open_fb = db.scalars(select(Feedback).where(Feedback.status.in_(("pending", "processing")))).all()
    if not open_fb:
        return {"reply": "没有待处理的反馈。"}
    groups = defaultdict(list)
    for f in open_fb:
        groups[(f.agent.name if f.agent else "未关联智能体", f.tag)].append(f)
    lines = [f"待处理反馈 {len(open_fb)} 条，归纳成 {len(groups)} 条迭代需求："]
    action = {
        "outdated": "核对并更新知识库",
        "off_topic": "调整提示词 / 意图判断",
        "missing": "评估是否新增能力或固定转人工",
        "other": "人工确认后归类",
    }
    for i, ((agent, tag), items) in enumerate(sorted(groups.items(), key=lambda kv: -len(kv[1])), 1):
        eg = "；".join(f"#{f.id} {f.content[:24]}" for f in items[:2])
        lines.append(f"{i}. 【{agent}】{rules.FEEDBACK_TAGS[tag]} ×{len(items)} → {action[tag]}（例：{eg}）")
    return {
        "reply": polish("把下面的反馈归纳整理成迭代需求清单，按优先级排序，保留反馈编号。", "\n".join(lines)),
        "links": [{"label": "去反馈工单", "to": "/feedback"}],
    }


@router.post("")
def ask(body: AskIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.skill not in SKILLS:
        raise HTTPException(400, "不认识的技能")
    fn = {
        "search": lambda: do_search(db, body.text),
        "check": lambda: do_check(db, body.text),
        "prompt": lambda: do_prompt(db, body.text),
        "qa": lambda: do_qa(db, body.text),
        "notice": lambda: do_notice(db, body.text),
        "inspection": lambda: do_inspection(db),
        "report": lambda: do_report(db),
        "digest": lambda: do_digest(db),
    }[body.skill]
    out = fn()
    return {
        "skill": body.skill,
        "skill_name": SKILLS[body.skill],
        "mode": "model" if config.LLM_API_KEY else "rules",
        "links": [],
        **out,
    }


@router.get("/skills")
def skills(user: User = Depends(current_user)):
    return {"skills": SKILLS, "model": bool(config.LLM_API_KEY)}
