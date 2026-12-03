"""docs/rules/phone_code.md 与 app/rules/phone_code.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc

from app.rules import phone_code as rules

DOC = RulesDoc("phone_code")


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_purposes():
    assert {row[1]: row[0] for row in DOC.table("用途")} == rules.PURPOSES


def test_send_and_check():
    table = {row[0]: row[1] for row in DOC.table("发送与校验")}
    assert number(table["验证码位数"], "位") == rules.CODE_DIGITS
    assert number(table["有效期"], "分钟") == rules.VALID_MINUTES
    assert number(table["重新获取间隔"], "秒") == rules.RESEND_SECONDS
    assert number(table["每天最多获取"], "次") == rules.DAILY_MAX
    assert number(table["最多输错"], "次") == rules.WRONG_MAX


def test_resident_sms_template():
    from pathlib import Path

    text = (Path(__file__).resolve().parents[2] / "docs" / "rules" / "phone_code.md").read_text(encoding="utf-8")
    row = next(line for line in text.splitlines() if "RESIDENT_CODE_SMS_TEMPLATE" in line)
    assert set(re.findall(r"`((?:resident|vault)_\w+)`", row)) == rules.RESIDENT_SMS_PURPOSES
    assert f"模板变量名为 `{rules.RESIDENT_SMS_CODE_PARAM}`" in row
