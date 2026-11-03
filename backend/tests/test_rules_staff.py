"""docs/rules/staff.md 与 app/rules/staff.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import staff as rules

DOC = RulesDoc("staff")


def test_roles():
    assert {row[1]: row[0] for row in DOC.table("角色")} == rules.ROLES
