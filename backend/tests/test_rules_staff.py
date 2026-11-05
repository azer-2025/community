"""docs/rules/staff.md 与 app/rules/staff.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import staff as rules

DOC = RulesDoc("staff")


def rows(title: str) -> dict[str, str]:
    return {row[0]: row[1] for row in DOC.table(title)}


def number(text: str, unit: str) -> int:
    match = re.fullmatch(rf"(\d+)\s*{unit}", text.strip())
    assert match, f"{DOC.name}：看不懂「{text}」，应为「数字 {unit}」"
    return int(match.group(1))


def test_roles():
    assert {row[1]: row[0] for row in DOC.table("角色")} == rules.ROLES


def test_password_rule():
    table = rows("密码规则")
    assert number(table["最短长度"], "位") == rules.PASSWORD_MIN_LENGTH
    assert number(table["最长长度"], "位") == rules.PASSWORD_MAX_LENGTH
    assert table["组成"] == "至少有一个字母和一个数字"


def test_login_lock():
    table = rows("登录锁定")
    assert number(table["连续输错次数"], "次") == rules.LOGIN_MAX_FAILURES
    assert duration(table["锁定时长"]) == rules.LOGIN_LOCK
