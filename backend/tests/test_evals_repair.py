"""报修评测集 agents/evals/repair.toml 的 expect 和规则一致（A2-26）。通用格式由 test_evals.py 检查。"""

import tomllib

from app.config import AGENTS_DIR
from app.rules.tickets import CATEGORIES, URGENCY

CASES = tomllib.loads((AGENTS_DIR / "evals" / "repair.toml").read_text(encoding="utf-8"))["case"]


def test_expect_uses_rule_values():
    for case in CASES:
        expect = case.get("expect", {})
        if not expect:
            continue  # 信息不全、判断不了分类的题不写
        where = case["id"]
        assert {"category", "urgency"} <= set(expect) <= {"category", "urgency", "created"}, (
            f"{where}：expect 写 category、urgency（都要有），对话最后应建单的再写 created = true"
        )
        assert expect.get("created", True) is True, f"{where}：不该建单的题不写 created，不要写 created = false"
        assert expect["category"] in CATEGORIES, f"{where}：分类「{expect['category']}」不在规则里"
        assert expect["urgency"] in URGENCY, f"{where}：紧急度「{expect['urgency']}」不在规则里"


def test_covers_every_urgency():
    assert {c["expect"]["urgency"] for c in CASES if c.get("expect")} == set(URGENCY)


def test_has_cases_that_create_tickets():
    created = [c for c in CASES if c.get("expect", {}).get("created")]
    assert created, "要有一路聊到建单的题（created = true），评测脚本才比对建成的分类和紧急度"
    assert {c["expect"]["urgency"] for c in created} == set(URGENCY)
