from pathlib import Path

from app.rules import family_care as rules

DOC = (Path(__file__).resolve().parents[2] / "docs" / "rules" / "family_care.md").read_text(encoding="utf-8")


def test_family_care_rules_match_documentation():
    for label_map in (rules.CHECKIN_STATES, rules.VISIT_STATES, rules.VISIT_OUTCOMES):
        for key, label in label_map.items():
            assert f"| `{key}` | {label} |" in DOC
    assert f"**{int(rules.DEMO_WAIT_WARNING.total_seconds() // 60)} 分钟**" in DOC
    assert f"**{rules.NOTE_MAX} 字**" in DOC
    assert f"**{rules.PAGE_SIZE} 条**" in DOC
