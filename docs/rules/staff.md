# 后台账号角色

> 两人内部定稿后由 B 发物业确认。代码里对应 `backend/app/rules/staff.py`，谁改规则谁在同一个 PR 里两边一起改；`backend/tests/test_rules_staff.py` 比对两边。

## 角色

| 角色 | 代码 |
|---|---|
| 平台管理员 | admin |
| 物业管家 | manager |
| 维修主管 | supervisor |
| 值班员 | duty |
| 物业客服 | cs |

一个账号只有一个角色，能看到的菜单按角色决定（见 `web/admin` 的菜单配置）。
