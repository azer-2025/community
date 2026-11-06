"""docs/rules/enterprise.md 与 app/rules/enterprise.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import enterprise as rules

DOC = RulesDoc("enterprise")


def test_roles():
    assert {row[1]: row[0] for row in DOC.table("角色")} == rules.ROLES
