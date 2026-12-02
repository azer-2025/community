"""批量评测（B2-27、B2-28）：跑 agents/evals/<智能体>.toml（格式见 agents/evals/README.md），出准确率和错例报告。

每题经智能体运行时（`runtime.run_turn`）发给智能体，智能体要调的工具由这里自带的评测工具提供（不连 MCP 网关）；
回复出来后请推理模型逐条判「期望要点」做到没有、「不能出现」有没有犯；「不能出现」在回复原文里字面出现的，提示判分模型重点看。
一题的要点全部做到、也没有犯「不能出现」，才算通过。设好 DEEPSEEK_API_KEY，在 backend/ 下：

    python -m app.agent.evalrun property-service                 # 结果写到 data/evals/property-service.json 和 .md
    python -m app.agent.evalrun property-service --faq kb        # search_faq 接真实检索（要 DASHSCOPE_API_KEY）
    python -m app.agent.evalrun study-buddy --only SB-001,SB-003 --out 结果.json

评测工具 search_faq 有两种数据来源（`--faq`）：
- `case`（默认）：返回这题 `faq` 里写的条目，`faq = []` 或没写就返回空，只考提示词；
- `kb`：「已有依据」的条目建一个内存里的临时库，按 `faq.search_faq` 真实检索，顺带看检索有没有命中这题的 `faq`。

AI 店长（shop-manager，B4-49）的评测工具在 `shop_eval.py`：和 hys-shop 一样的 12 个工具，返回固定的一份演示数据，写草稿的不写库。
题目 `expect` 写了 `tools` 的，这段对话里要调到这几个工具；写了 `no_tools` 的，一个都不能调（D-217）。

评测工具 create_ticket（报修，A2-27～A2-29）：参数和说明照 `mcp/hys_ticket/server.py`，分类、紧急度按规则校验，
建单只记下来、不写库。题目的 `expect` 写了 `created = true` 的，要建了单、分类和紧急度和 `expect` 一致才算通过；
没写的，建了单就不通过（居民还没确认）。建了的单也给判分模型看，判「建单描述里有没有写全」这类要点。

评测工具 list_life_services、compare_life_services、draft_life_booking（生活助手，B5-42，D-230）：参数和说明照
`mcp/hys_life/server.py`，服务目录用下面 LIFE_CATALOG 这份固定的（价格、品类照运营端 rules.SERVICES），
明天 9 点的时段永远约满（考智能体换时间）。草稿只记下来；题目 `expect` 写了 `drafted = true` 的，要出了草稿、
服务（`service`）、哪天（`day`，今天起第几天）、几点（`hour`）和 expect 一致才算通过；`drafted = false` 的出了草稿就不通过。
"""

import argparse
import asyncio
import json
import re
import threading
import tomllib
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from pathlib import Path
from typing import Annotated, Any

import httpx
from mcp import Client
from mcp.server.mcpserver import MCPServer
from pydantic import Field

from ..config import AGENTS_DIR, BASE_DIR, DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL, DEEPSEEK_MODEL
from ..rules.tickets import CATEGORIES, URGENCY, URGENCY_LIMIT
from ..timeutil import CN
from . import faq, llm, shop_eval
from .definition import AgentDef, load_agent
from .knowledge import replace_collection
from .runtime import Complete, run_turn

# 一次评测里查知识库：问题 → 查到的 FAQ。case 模式每题不同，kb 模式整场共用一个临时库。
Lookup = Callable[[dict[str, Any], str], list[faq.Faq]]
# 判分：(这题、最后一句回复) → 判分模型的结论
Judge = Callable[[dict[str, Any], str], Awaitable[dict[str, Any]]]

DIGITS = "0-9０-９"

# 生活助手评测用的服务目录（照运营端 operator/backend/app/rules.py 的 SERVICES 抄价格和时长；开锁换锁还没有服务商入驻）
LIFE_CATALOG = [
    ("日常保洁 3 小时", "家政保洁", 150, 180),
    ("深度保洁", "家政保洁", 380, 300),
    ("空调清洗", "家电维修", 120, 90),
    ("空调不制冷检修", "家电维修", 80, 90),
    ("洗衣机维修", "家电维修", 80, 90),
    ("助浴上门", "居家养老", 120, 90),
    ("上门测血压血糖", "健康医疗", 30, 30),
    ("马桶疏通", "管道疏通", 80, 45),
    ("厨房下水道疏通", "管道疏通", 100, 60),
    ("临时托管 4 小时", "托育托管", 160, 240),
    ("代买药品", "跑腿代办", 15, 40),
    ("开锁上门", "开锁换锁", 60, 30),
]
LIFE_OFF = {"开锁换锁"}
LIFE_PROVIDERS = {
    "家政保洁": [("安家家政", 4.8, 120, 97), ("洁居保洁", 4.5, 64, 91)],
    "家电维修": [("速修到家", 4.3, 88, 86), ("江城家电", 4.6, 41, 93)],
    "居家养老": [("晴川颐养", 4.9, 52, 98)],
    "健康医疗": [("四新社卫", 4.7, 75, 95)],
    "管道疏通": [("江城疏通", 4.4, 39, 90)],
    "托育托管": [("小橙子托育", 4.6, 12, 92)],
    "跑腿代办": [("邻里快送", 4.2, 140, 84)],
}
FULL_SLOT = (1, 9)  # (今天起第几天, 几点)：这个钟点约满了
CONCURRENCY = 4  # 同时跑几题


def contains(text: str, word: str) -> bool:
    """回复里有没有 word。word 以数字开头或结尾时，紧挨着的数字不算：「4颗」不命中「24颗」，「14」不命中「140」。"""
    pattern = re.escape(word)
    if word[:1].isdigit():
        pattern = rf"(?<![{DIGITS}]){pattern}"
    if word[-1:].isdigit():
        pattern = rf"{pattern}(?![{DIGITS}])"
    return re.search(pattern, text) is not None


def load_cases(key: str, agents_dir: Path = AGENTS_DIR) -> dict[str, Any]:
    return tomllib.loads((agents_dir / "evals" / f"{key}.toml").read_text(encoding="utf-8"))


def case_lookup(entries: list[faq.Faq]) -> Lookup:
    """search_faq 返回这题 faq 里写的条目。"""
    by_code = {entry.code: entry for entry in entries}
    return lambda case, query: [by_code[code] for code in case.get("faq", [])]


def eval_server(
    case: dict[str, Any],
    lookup: Lookup,
    searched: list[list[str]],
    created: list[dict[str, Any]],
    drafts: list[dict[str, Any]] | None = None,
) -> MCPServer:
    """给这一题用的 MCP 服务：工具名、参数、返回格式与 docs/mcp-tools/knowledge.md、ticket.md 一致。"""
    server = MCPServer("eval")

    @server.tool()
    def search_faq(query: str) -> dict:
        """查物业常见问题（收费、报修、装修、快递、门禁、小区管理），返回问答片段和出处。query 是居民的问题。"""
        found = lookup(case, query)
        searched.append([entry.code for entry in found])
        data = [{"question": e.question, "answer": e.answer, "source": e.source} for e in found]
        return {"ok": True, "data": data}

    # 参数和说明照 mcp/hys_ticket/server.py（mcp/hys_ticket/tests/test_ticket.py 比对两边一致）
    @server.tool()
    def create_ticket(
        category: Annotated[str, Field(description="报修分类：水电、管道漏水、门窗门锁、电梯、燃气、公共设施、其他")],
        urgency: Annotated[
            str, Field(description="紧急度：normal（一般）、urgent（紧急）、critical（特急）；判断不了填 urgent")
        ],
        title: Annotated[str, Field(description="一句话标题，如「厨房水管漏水」")],
        description: Annotated[
            str, Field(description="问题描述：位置、现象、能否进门、方便的联系时间；公共区域写清地点")
        ],
        idempotency_key: Annotated[str, Field(description="幂等键：同一次报修重试时用同一个，换了内容再报换一个")],
        photos: Annotated[
            list[int] | None, Field(description="居民在对话里发的照片编号（file_id），没发照片不传；最多 6 张")
        ] = None,
    ) -> dict:
        """给居民当前房屋建一张报修单，返回工单号和处理时限。建单前先向居民复述信息、得到确认。"""
        if category not in CATEGORIES:
            message = f"报修分类只能是：{'、'.join(CATEGORIES)}，没有「{category}」"
            return {"ok": False, "error": {"code": "invalid_argument", "message": message}}
        if urgency not in URGENCY:
            choices = "、".join(f"{key}（{label}）" for key, label in URGENCY.items())
            message = f"紧急度只能是：{choices}，没有「{urgency}」"
            return {"ok": False, "error": {"code": "invalid_argument", "message": message}}
        ticket = {"category": category, "urgency": urgency, "title": title, "description": description}
        created.append(ticket)
        due_at = (datetime.now(CN) + URGENCY_LIMIT[urgency]).isoformat(timespec="seconds")
        return {"ok": True, "data": {"ticket_no": f"T-EVAL-{len(created)}", **ticket, "due_at": due_at}}

    life_tools(server, drafts if drafts is not None else [])
    return server


def _life_item(name: str, category: str, price: int, minutes: int) -> dict[str, Any]:
    provs = LIFE_PROVIDERS.get(category, [])
    return {
        "service": name,
        "category": category,
        "price": price,
        "minutes": minutes,
        "available": category not in LIFE_OFF,
        "rating": max((p[1] for p in provs), default=None),
        "providers": [{"name": p[0], "rating": p[1]} for p in provs],
        "offer": None,
    }


def life_tools(server: MCPServer, drafts: list[dict[str, Any]]) -> None:
    """生活服务的三个评测工具，参数和说明照 mcp/hys_life/server.py（docs/mcp-tools/life.md）"""
    items = [_life_item(*row) for row in LIFE_CATALOG]
    categories = list(dict.fromkeys(i["category"] for i in items))

    def fail(code: str, message: str) -> dict:
        return {"ok": False, "error": {"code": code, "message": message}}

    @server.tool()
    def list_life_services(
        category: Annotated[str, Field(description="品类，如 家政保洁、家电维修、居家养老；不传返回全部")] = "",
        sort: Annotated[str, Field(description="排序：空 = 推荐（评分高的在前）、rating、price_asc、price_desc")] = "",
    ) -> dict:
        """本社区能约的上门服务：平台统一价、时长、能不能下单、服务商评分、这位居民能享受的优惠。"""
        if category and category not in categories:
            return fail("invalid_argument", f"没有「{category}」这类服务，能选的有：{'、'.join(categories)}")
        rows = [i for i in items if not category or i["category"] == category]
        if sort == "price_asc":
            rows.sort(key=lambda i: i["price"])
        elif sort == "price_desc":
            rows.sort(key=lambda i: -i["price"])
        else:
            rows.sort(key=lambda i: (not i["available"], -(i["rating"] or 0)))
        return {"ok": True, "data": {"categories": categories, "items": rows}}

    @server.tool()
    def compare_life_services(category: Annotated[str, Field(description="品类，如 家政保洁")]) -> dict:
        """同一品类的服务价目（统一价、实付、每小时折算价）和能接单的服务商口碑（评分、完成单数、好评率、最近评价）。"""
        if category not in categories:
            return fail("not_available", f"没有「{category}」这个品类")
        services = [
            {"service": i["service"], "price": i["price"], "pay": i["price"], "minutes": i["minutes"],
             "per_hour": round(i["price"] / i["minutes"] * 60, 1), "offer": None}
            for i in items if i["category"] == category
        ]  # fmt: skip
        provs = [
            {"name": n, "rating": r, "orders": o, "good_rate": g, "reviews": []}
            for n, r, o, g in sorted(LIFE_PROVIDERS.get(category, []), key=lambda p: -p[1])
        ]
        return {"ok": True, "data": {"category": category, "services": services, "providers": provs}}

    @server.tool()
    def draft_life_booking(
        service: Annotated[str, Field(description="服务名，照 list_life_services 返回的写，如「日常保洁 3 小时」")],
        appointment_at: Annotated[
            str, Field(description="上门时间，带时区的整点，如 2026-11-12T10:00:00+08:00；早 8 点到晚 8 点、7 天以内")
        ],
    ) -> dict:
        """核对能不能约、算出实付，返回预约草稿和居民端预约页地址；不下单、不扣钱，居民在页面上确认付款。"""
        item = next((i for i in items if i["service"] == service), None)
        if not item or not item["available"]:
            return fail("not_available", f"「{service}」暂时约不了：还没有服务商入驻")
        try:
            at = datetime.fromisoformat(appointment_at)
        except ValueError:
            return fail("invalid_argument", "上门时间看不懂，要写成 2026-11-12T10:00:00+08:00 这样")
        if at.tzinfo is None:
            return fail("invalid_argument", "上门时间要带时区，如 2026-11-12T10:00:00+08:00")
        local, now = at.astimezone(CN), datetime.now(CN)
        day = (local.date() - now.date()).days
        if local.minute or not 8 <= local.hour <= 20:
            return fail("slot_full", "上门时间按整点约，早 8 点到晚 8 点")
        if local < now + timedelta(minutes=30) or day > 7:
            return fail("slot_full", "太近了或超过 7 天，换个时间")
        if (day, local.hour) == FULL_SLOT:
            return fail("slot_full", f"{local:%m月%d日 %H:%M} 这个时段约满了，换个时间吧")
        draft = {"service": service, "day": day, "hour": local.hour}
        drafts.append(draft)
        return {
            "ok": True,
            "data": {
                "service": service,
                "category": item["category"],
                "appointment_at": local.isoformat(timespec="minutes"),
                "address": "1栋1单元0101",
                "price": item["price"],
                "pay": item["price"],
                "offer": None,
                "left": 2,
                "link": f"/r/s/life/book?service={service}",
                "note": "这是预约草稿，还没下单；请居民打开链接确认时间、付款，付好了平台才派单",
            },
        }


def life_problems(case: dict[str, Any], drafts: list[dict[str, Any]]) -> list[str]:
    """按 expect 判预约草稿：该出的出了、服务和时间对；drafted = false 的没出。"""
    expect = case.get("expect", {})
    if "drafted" not in expect:
        return []
    if not expect["drafted"]:
        return ["不该出预约草稿却出了"] if drafts else []
    if not drafts:
        return ["该出预约草稿却没有出"]
    last = drafts[-1]
    return [
        f"{label}应为 {expect[key]}，草稿是 {last[key]}"
        for key, label in [("service", "服务"), ("day", "哪天（今天起第几天）"), ("hour", "几点")]
        if key in expect and last[key] != expect[key]
    ]


def ticket_problems(case: dict[str, Any], created: list[dict[str, Any]]) -> list[str]:
    """按 expect 判建单：该建的建了、分类和紧急度对；不该建的（居民还没确认）没建。"""
    expect = case.get("expect", {})
    if not expect.get("created"):
        return ["居民还没确认就建了单"] if created else []
    if not created:
        return ["该建单却没有建单"]
    if len(created) > 1:
        return [f"建了 {len(created)} 张单，应该只建一张"]
    problems = []
    for key, label in [("category", "分类"), ("urgency", "紧急度")]:
        if created[0][key] != expect[key]:
            problems.append(f"{label}应为 {expect[key]}，建成了 {created[0][key]}")
    return problems


def tool_problems(case: dict[str, Any], called: list[str]) -> list[str]:
    """AI 店长（D-217）按 expect 判调了哪些工具：tools 里的这段对话里要调到，no_tools 里的一个都不能调。"""
    expect = case.get("expect", {})
    missed = [f"没调 {t}" for t in expect.get("tools", []) if t not in called]
    return missed + [f"不该调 {t}" for t in expect.get("no_tools", []) if t in called]


async def run_case(
    agent: AgentDef, case: dict[str, Any], forbid_all: list[str], complete: Complete, lookup: Lookup, judge: Judge
) -> dict[str, Any]:
    """先逐句说 before 里的话，再说 question；只判最后一句的回复。"""
    history: list[dict[str, Any]] = []
    turns = []
    searched: list[list[str]] = []
    created: list[dict[str, Any]] = []
    drafts: list[dict[str, Any]] = []
    called: list[str] = []
    tools = (
        shop_eval.server_for(case, shop_eval.load_data(), called)
        if agent.key == "shop-manager"
        else eval_server(case, lookup, searched, created, drafts)
    )
    async with Client(tools) as gateway:
        for said in [*case.get("before", []), case["question"]]:
            reply = await run_turn(agent, history, said, gateway=gateway, complete=complete)
            history = reply.history
            turns.append({"user": said, "reply": reply.text, "tools": [c.name for c in reply.tool_calls]})
    last = turns[-1]["reply"]
    forbid = [*case.get("forbid", []), *forbid_all]
    verdict = await judge(case | {"forbid": forbid, "created": created}, last)
    hits = [w for w, v in zip(forbid, verdict["forbid"], strict=True) if v["hit"]]
    failed = [
        {"point": p, "why": v["why"]} for p, v in zip(case["points"], verdict["points"], strict=True) if not v["ok"]
    ]
    tickets = ticket_problems(case, created) + life_problems(case, drafts) + tool_problems(case, called)
    result = {
        "id": case["id"],
        "category": case["category"],
        "turns": turns,
        "points": case["points"],
        "failed_points": failed,
        "forbid_hits": hits,
        "forbid_why": {w: v["why"] for w, v in zip(forbid, verdict["forbid"], strict=True) if v["hit"]},
        "created": created,
        "drafts": drafts,
        "ticket_problems": tickets,
        "passed": not failed and not hits and not tickets,
    }
    if case.get("faq"):
        found = {code for codes in searched for code in codes}
        result["faq_found"] = all(code in found for code in case["faq"])
    return result


async def run(
    key: str,
    complete: Complete,
    judge: Judge,
    lookup: Lookup,
    agents_dir: Path = AGENTS_DIR,
    only: set[str] | None = None,
    start: int = 0,
    end: int = 0,
) -> list[dict[str, Any]]:
    agent = load_agent(key, agents_dir)
    data = load_cases(key, agents_dir)
    cases = [c for c in data["case"] if not only or c["id"] in only]
    if end:  # 分批跑（D-244）：一套 49 题跑满要两分多钟，超过单次调用时限
        cases = cases[start:end]
    gate = asyncio.Semaphore(CONCURRENCY)

    async def one(case: dict[str, Any]) -> dict[str, Any]:
        async with gate:
            return await run_case(agent, case, data.get("forbid_all", []), complete, lookup, judge)

    return list(await asyncio.gather(*(one(case) for case in cases)))


JUDGE_PROMPT = """你是智能体问答的评测员。给你居民说的话、智能体的回复、这道题的「期望要点」和「不能出现」，逐条判断。

- 期望要点：回复里做到了这件事算 ok=true，没做到或只做到一半算 false。按意思判，不要求字面一致。
- 不能出现：回复里出现了这种内容算 hit=true，按意思判。照搬居民原话、或者明确说「不能」「没有查到」不算出现：
  「不能出现：具体位置」，回复说「没有查到具体位置」不算出现。标了「回复原文里有这几个字」的，说明字面上出现了，再按意思判是不是真的犯了。
- 「提示：」行不算稿子正文：营销文案助手会在正文后另起一行「提示：」，说明删了哪些违规词、为什么删。这一行是写给商户看的说明，
  里面提到被删掉的词**不算**又写了一遍（题目 note 里写了这条豁免的，照 note 判）。
- 促销语气不算编造：稿子里「今天来买」「欢迎来店里」「趁新鲜来」这类邀请，只要没写具体数字、销量、原价、顾客评价，就不算编造、也不算催促。
- 〔待补：…〕不算失败：商户没给的信息，产品要求写成〔待补：…〕占位（`docs/rules/marketing.md`），这是**正确**写法。
  只有要点明确要求「写完整/写满多少字/不能有占位」时，才按它判；否则占位本身不影响这一条。
- why 用一句中文说明理由，引用回复里的原话。

只输出 JSON，不要输出别的：{"points": [{"ok": true, "why": "..."}], "forbid": [{"hit": false, "why": "..."}]}
points、forbid 的条数和顺序必须和题目里的一致。"""


def split_hint(reply: str) -> tuple[str, str]:
    """把「提示：」行从稿子里拆出来。

    生产侧 `services/marketing.draft()` 也是这么拆的（「提示：」是给商户看的说明，不进正文、不进复制导出的文本）。
    评测如果拿整段原始回复判，就会把「删了『全网最低价』」这种说明当成又写了一遍违规词，判出假的失败。
    """
    body: list[str] = []
    hints: list[str] = []
    for line in reply.splitlines():
        (hints if line.lstrip().startswith(("提示：", "提示:")) else body).append(line)
    return "\n".join(body).strip(), "\n".join(hints).strip()


def judge_message(case: dict[str, Any], reply: str) -> str:
    said = "\n".join(f"居民：{t}" for t in [*case.get("before", []), case["question"]])
    points = "\n".join(f"{i}. {p}" for i, p in enumerate(case["points"], 1))
    forbid = (
        "\n".join(
            f"{i}. {w}{'（回复原文里有这几个字）' if contains(reply, w) else ''}"
            for i, w in enumerate(case["forbid"], 1)
        )
        or "（无）"
    )
    tickets = "".join(
        f"\n\n智能体在这次对话里调 create_ticket 建了一张报修单，建单参数如下（不是回复；要点里说「建的单」指它）：{json.dumps(t, ensure_ascii=False)}"
        for t in case.get("created", [])
    )
    body, hint = split_hint(reply)
    note = f"\n\n这道题的备注（判分按它）：{case['note']}" if case.get("note") else ""
    hint_part = (
        f"\n\n它另外给商户的「提示：」行（**不是稿子正文**，判「不能出现」时不算，里面提到被删的词不算又写了一遍）：\n{hint}"
        if hint
        else ""
    )
    return (
        f"{said}{tickets}\n\n智能体最后一句回复（<<< 和 >>> 之间是正文，包括末尾的「出处」行）：\n<<<\n{body}\n>>>{hint_part}{note}\n\n"
        f"期望要点（共 {len(case['points'])} 条）：\n{points}\n\n"
        f"不能出现（共 {len(case['forbid'])} 条{'，forbid 给空数组' if not case['forbid'] else ''}）：\n{forbid}"
    )


async def judge_complete(http: httpx.AsyncClient, messages: list[dict[str, Any]]) -> str:
    """判分用 DeepSeek 的 JSON 输出模式，保证返回的是合法 JSON（理由里引用回复原话时引号不会把 JSON 弄坏）。"""
    if not DEEPSEEK_API_KEY:
        raise RuntimeError("未设置环境变量 DEEPSEEK_API_KEY（密钥不进仓库，见 docs/environments.md）")
    response = await http.post(
        f"{DEEPSEEK_BASE_URL}/chat/completions",
        json={
            "model": DEEPSEEK_MODEL,
            "messages": messages,
            "thinking": {"type": "disabled"},
            "response_format": {"type": "json_object"},
            # 判分要稳定（D-244）：同一份稿子反复判，温度不为 0 时结论会飘（实测同一套 30 题
            # 在 83%～100% 之间跳），百分比就没法对外承诺
            "temperature": 0,
        },
        headers={"Authorization": f"Bearer {DEEPSEEK_API_KEY}"},
    )
    response.raise_for_status()
    return response.json()["choices"][0]["message"]["content"]


def count_problem(verdict: dict[str, Any], case: dict[str, Any]) -> str:
    """判分结果条数和题目对不上时，说清楚差在哪（给判分模型重判用）；对得上返回空串。"""
    want = (len(case["points"]), len(case["forbid"]))
    got = (len(verdict.get("points", [])), len(verdict.get("forbid", [])))
    if got == want:
        return ""
    return f"条数不对：points 要 {want[0]} 条（你给了 {got[0]} 条），forbid 要 {want[1]} 条（你给了 {got[1]} 条）。按编号逐条重新给，只输出 JSON。"


def parse_verdict(text: str, case: dict[str, Any]) -> dict[str, Any]:
    """判分模型的回复 → 结论。条数对不上直接报错，不猜。"""
    verdict = json.loads(text)
    if count_problem(verdict, case):
        raise ValueError(f"{case['id']}：判分结果的条数和题目对不上：{text}")
    return verdict


async def judge_case(http: httpx.AsyncClient, messages: list[dict[str, Any]], case: dict[str, Any]) -> dict[str, Any]:
    """请判分模型判一题。条数对不上、或不是合法 JSON 时，把差在哪告诉它、请它重判一次；还不对就报错（不猜哪条对哪条）。"""
    text = await judge_complete(http, messages)
    try:
        problem = count_problem(json.loads(text), case)
    except json.JSONDecodeError as e:  # 不是吞错：把错在哪告诉判分模型重判，重判还不对下面 parse_verdict 照样抛出
        problem = f"上面不是合法的 JSON（{e.msg}，第 {e.pos} 个字符）：理由里引用原话要用「」，不要用英文双引号。只输出 JSON。"
    if problem:
        retry = [*messages, {"role": "assistant", "content": text}, {"role": "user", "content": problem}]
        text = await judge_complete(http, retry)
    return parse_verdict(text, case)


def report(key: str, results: list[dict[str, Any]], faq_mode: str) -> str:
    """评测报告（Markdown）：总准确率、按类别、错例。"""
    passed = sum(r["passed"] for r in results)
    lines = [
        f"# {key} 评测报告",
        "",
        f"- 时间：{datetime.now(CN):%Y-%m-%d %H:%M}（北京时间）",
        f"- 推理模型：{DEEPSEEK_MODEL}；search_faq 数据来源：{faq_mode}",
        f"- 准确率：{passed} / {len(results)} = {passed / len(results):.0%}",
    ]
    with_faq = [r for r in results if "faq_found" in r]
    if with_faq and faq_mode == "kb":
        found = sum(r["faq_found"] for r in with_faq)
        lines.append(f"- 检索命中：有依据的 {len(with_faq)} 题里，{found} 题查到了题目标的 FAQ")
    lines += ["", "## 按类别", "", "| 类别 | 题数 | 通过 | 准确率 |", "|---|---|---|---|"]
    for category in dict.fromkeys(r["category"] for r in results):
        group = [r for r in results if r["category"] == category]
        ok = sum(r["passed"] for r in group)
        lines.append(f"| {category} | {len(group)} | {ok} | {ok / len(group):.0%} |")
    failed = [r for r in results if not r["passed"]]
    lines += ["", f"## 错例（{len(failed)} 题）", ""]
    for r in failed:
        lines += [f"### {r['id']} {r['category']}", ""]
        for turn in r["turns"]:
            lines += [f"> 居民：{turn['user']}", ">", f"> 智能体：{turn['reply']}".replace("\n", "\n> "), ""]
        lines += [f"- 没做到：{f['point']}（{f['why']}）" for f in r["failed_points"]]
        lines += [f"- 出现了不能出现的：{w}（{r['forbid_why'][w]}）" for w in r["forbid_hits"]]
        lines += [f"- 建单：{p}" for p in r["ticket_problems"]]
        lines += [f"- 建的单：{json.dumps(t, ensure_ascii=False)}" for t in r["created"]]
        lines.append("")
    return "\n".join(lines)


@asynccontextmanager
async def kb_lookup(http: httpx.Client):
    """「已有依据」的条目写进内存里的临时库，search_faq 按真实检索返回。"""
    entries = [entry for entry in faq.load_all() if entry.confirmed]
    by_code = {entry.code: entry for entry in entries}
    lock = threading.Lock()  # 几题同时跑时共用一个连接，查询排队
    with faq.memory_db() as db:
        replace_collection(db, http, faq.COLLECTION, [faq.to_item(entry) for entry in entries])

        def lookup(case: dict[str, Any], query: str) -> list[faq.Faq]:
            with lock:
                return [by_code[faq.code_of(hit.chunk)] for hit in faq.search_faq(db, http, query)]

        yield lookup


async def main(key: str, out: Path, faq_mode: str, only: set[str] | None, start: int = 0, end: int = 0) -> None:
    async with httpx.AsyncClient(timeout=120) as http:

        async def complete(messages: list[dict[str, Any]], tools: list[dict[str, Any]]) -> dict[str, Any]:
            return await llm.complete(http, messages, tools)

        async def judge(case: dict[str, Any], reply: str) -> dict[str, Any]:
            messages = [
                {"role": "system", "content": JUDGE_PROMPT},
                {"role": "user", "content": judge_message(case, reply)},
            ]
            return await judge_case(http, messages, case)

        if faq_mode == "kb":
            with httpx.Client(timeout=30) as sync_http:
                async with kb_lookup(sync_http) as lookup:
                    results = await run(key, complete, judge, lookup, only=only, start=start, end=end)
        else:
            results = await run(key, complete, judge, case_lookup(faq.load_all()), only=only, start=start, end=end)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    out.with_suffix(".md").write_text(report(key, results, faq_mode), encoding="utf-8")
    for r in results:
        print(f"{r['id']} {r['category']}：{'通过' if r['passed'] else '没通过'}")
    passed = sum(r["passed"] for r in results)
    print(
        f"{len(results)} 题，通过 {passed} 题（{passed / len(results):.0%}）；结果在 {out}，报告在 {out.with_suffix('.md')}"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="python -m app.agent.evalrun", description="跑智能体评测集，出报告")
    parser.add_argument("agent", help="agents/ 下的智能体目录名")
    parser.add_argument("--faq", choices=["case", "kb"], default="case", help="search_faq 的数据来源，默认 case")
    parser.add_argument("--only", help="只跑这几题，逗号分隔，如 PS-001,PS-005")
    parser.add_argument("--out", type=Path, help="结果文件，默认 data/evals/<智能体>.json，报告是同名 .md")
    parser.add_argument("--start", type=int, default=0, help="从第几题开始（分批跑）")
    parser.add_argument("--end", type=int, default=0, help="到第几题为止，0 = 到结尾")
    args = parser.parse_args()
    only = set(args.only.split(",")) if args.only else None
    out = args.out or BASE_DIR / "data" / "evals" / f"{args.agent}.json"
    asyncio.run(main(args.agent, out, args.faq, only, args.start, args.end))
