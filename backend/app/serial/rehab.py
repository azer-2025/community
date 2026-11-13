from html import escape

from ..models.rehab import RehabPlan, RehabSession, RehabShare
from ..rules import rehab as rules
from ..timeutil import cn_iso

DISCLAIMER = "动作指导仅供参考，不替代医生诊断和康复师当面指导；开始前请先问过主治医生或康复师"


def program_out(key: str, full: bool = True) -> dict:
    p = rules.PROGRAMS[key]
    out = {
        "key": key,
        "name": p["name"],
        "for": p["for"],
        "weeks": p["weeks"],
        "days_per_week": p["days_per_week"],
        "count": len(p["exercises"]),
        "caution": p["caution"],
    }
    if full:
        out["exercises"] = [{**e, "how": list(e["how"]), "pose_name": rules.POSES[e["pose"]]} for e in p["exercises"]]
    return out


def plan_out(plan: RehabPlan) -> dict:
    return {
        "id": plan.id,
        "start_date": plan.start_date.isoformat(),
        "note": plan.note,
        "program": program_out(plan.program),
    }


def session_out(row: RehabSession, program: str) -> dict:
    names = {e["key"]: e["name"] for e in rules.PROGRAMS[program]["exercises"]}
    return {
        "id": row.id,
        "day": row.day.isoformat(),
        "complete": row.complete,
        "seconds": row.seconds,
        "pain": row.pain,
        "note": row.note,
        "exercises": [{**d, "name": names.get(d["key"], d["key"])} for d in row.exercises],
        "created_at": cn_iso(row.created_at),
    }


def share_out(row: RehabShare) -> dict:
    """link 是站内路径，页面前面拼上当前域名再给居民复制。"""
    return {
        "id": row.id,
        "link": f"/api/rehab/share/{row.token}",
        "expires_at": cn_iso(row.expires_at),
    }


def share_page(text: str) -> str:
    """康复师打开的只读页面：就是那段摘要，手机上好读。"""
    body = "".join(f"<p>{escape(line)}</p>" for line in text.splitlines())
    return f"""<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>康复训练记录</title><style>
body{{margin:0;background:#f5f5f7;font:16px/1.7 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#1d1d1f}}
main{{max-width:560px;margin:0 auto;padding:20px 16px 40px}}
article{{background:#fff;border-radius:16px;padding:16px 18px}} p{{margin:0 0 6px;white-space:pre-wrap}}
p:first-child{{font-size:19px;font-weight:600;margin-bottom:10px}} small{{display:block;color:#86868b;margin-top:14px}}
</style></head><body><main><article>{body}</article>
<small>由汉阳澍社区居民端「康复训练」生成，居民自己打卡记录。{escape(DISCLAIMER)}。</small></main></body></html>"""
