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


def test_pilot_rules_match_documentation():
    assert f"| 楼栋默认启用 `pilot_enabled` | `{str(rules.PILOT_DEFAULT_ENABLED).lower()}` |" in DOC
    assert f"| 默认服务时段 `service_hours` | {rules.PILOT_SERVICE_HOURS} |" in DOC
    assert not rules.PILOT_DUTY_PHONE and "| 默认值班电话 `duty_phone` | 空字符串，" in DOC
    assert f"| 未开放错误码 | `{rules.PILOT_NOT_OPEN}` |" in DOC
    assert f"| 未开放提示 | {rules.PILOT_CLOSED_MESSAGE} |" in DOC
    assert f"| 核实工单标题 | {rules.PILOT_VISIT_TITLE} |" in DOC
    assert f"| 管理操作日志 | `{rules.PILOT_OPERATION}` |" in DOC
    assert f"| 邀请有效期 | **{rules.INVITATION_HOURS} 小时** |" in DOC
    assert f"| 每个邀请手机号每日最多生成 | **{rules.INVITATION_DAILY_MAX} 份** |" in DOC
    assert rules.RESIDENCE_CONFLICT in DOC
