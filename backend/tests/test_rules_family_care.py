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


def test_care_grant_scopes_and_summaries_match_documentation():
    section = DOC.split("## 分项照护授权", 1)[1].split("## 上门核实状态", 1)[0]
    assert len(rules.GRANT_FIELDS) == 6
    for field in rules.GRANT_FIELDS:
        assert f"| `{field}` | `{str(rules.GRANT_DEFAULT).lower()}` |" in section
    assert f"**{rules.CHRONIC_SUMMARY_DAYS} 日**" in section
    for code, level in rules.CHRONIC_SUMMARY_LEVELS.items():
        assert f"`{code}`" in section
        assert f"| `{level}` | {rules.CHRONIC_SUMMARY_LABELS[level]} |" in section
    for level, label in rules.SECURITY_SUMMARY_LABELS.items():
        assert f"| `{level}` | {label} |" in section


def test_brief_rules_match_documentation():
    section = DOC.split("## 今日平安简报", 1)[1].split("## 上门核实状态", 1)[0]
    assert f"| 简报缓存 | **{rules.BRIEF_CACHE_SECONDS} 秒** |" in section
    assert f"| 内网模型失败后重试间隔 | **{rules.BRIEF_RETRY_SECONDS} 秒** |" in section
    assert f"| 每个进程缓存上限 | **{rules.BRIEF_CACHE_LIMIT} 条** |" in section
    assert f"| 内网模型请求超时 | **{rules.BRIEF_MODEL_TIMEOUT_SECONDS} 秒** |" in section
    assert set(rules.BRIEF_CHECKIN_PHRASES) == {*rules.CHECKIN_STATES, "away"}


def test_visit_note_timeline_rules_match_documentation():
    section = DOC.split("## 核实回执", 1)[1].split("## 本地联调", 1)[0]
    assert f"每页 **{rules.PAGE_SIZE} 条**" in section
    assert f"预览最多 **{rules.VISIT_NOTE_PREVIEW_LIMIT} 条**" in section
    assert f"通用工单时间线只记录「{rules.VISIT_SUPPLEMENT_EVENT}」动作" in section
