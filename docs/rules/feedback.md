# 居民意见反馈规则

> 来源 D-115。代码里对应 `backend/app/rules/feedback.py`，谁改规则谁在同一个 PR 里两边一起改；`backend/tests/test_rules_feedback.py` 比对两边。

居民在居民端提的意见存在中台；运营端（`operator/`）从中台内部接口 `/api/internal/feedback` 拉过去，进它的「反馈处理」流程（分配、修复、关闭）。

## 分类

| 居民端显示 | 代码 |
|---|---|
| 答非所问 | off_topic |
| 信息过时 | outdated |
| 功能缺失 | missing |
| 其他 | other |

- 代码和运营端反馈的标签（`operator/backend/app/rules.py` 的 `FEEDBACK_TAGS`）一一对应，运营端拉过去直接用。

## 入口

| 入口 | 代码 |
|---|---|
| 对话里点「回答不对」 | chat |
| 设置页「反馈问题」 | settings |

- 从对话里提的，带上居民问的那句话和 AI 的回答，运营端看得到上下文。

## 限制

| 项目 | 规定 |
|---|---|
| 反馈内容最多 | 500 字 |
| 问题和回答各最多 | 2000 字 |

- 运营端看到的居民只写「几栋住户」，不带姓名、房号和手机号。
