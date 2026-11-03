"""业务规则：一个域一个文件，与 docs/rules/<域>.md 一一对应，改规则两边同一个 PR 一起改。

代码里不写死时限、分类、角色名，一律从这里引用，如 `from app.rules.tickets import URGENCY_LIMIT`。
"""
