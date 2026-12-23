"""docs/rules/resident_points.md 与 app/rules/resident_points.py 必须一致。"""

from rules_doc import RULES_DOCS

from app.rules import resident_points as rules

TEXT = (RULES_DOCS / "resident_points.md").read_text(encoding="utf-8")
LINES = TEXT.splitlines()


def test_free_and_plans_match_doc():
    assert f"首次访问发 {rules.FREE_MONTH} 分" in TEXT
    line = next(line for line in LINES if "每月分别为" in line)
    assert "、".join(p[0] for p in rules.PLANS.values()) in line
    assert "、".join(str(p[3]) for p in rules.PLANS.values()) in line
    assert "、".join(f"{p[1] / 100:g}" for p in rules.PLANS.values()) in line
    assert "年价为月价的十倍" in line


def test_top_up_bonus_matches_doc():
    line = next(line for line in LINES if "依次赠" in line)
    assert "、".join(f"{amount / 100:g}" for amount in rules.TOP_UP) in line
    assert "、".join(str(bonus) for bonus in rules.TOP_UP.values()) in line


def test_prices_are_well_formed():
    assert rules.PRICES
    assert all(name and price > 0 for name, price in rules.PRICES.values())
    assert "app/rules/resident_points.py 的 PRICES 报价" in TEXT
