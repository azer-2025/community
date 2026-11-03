# D-007 前端接口类型暂不自动生成

- 日期：2026-11-02
- 决定：暂不用 openapi-typescript 从后端生成前端类型，`web/admin/src/types.ts` 继续手写。
- 理由：后端 53 个接口直接返回 dict、没有 `response_model`，生成出来的类型都是空的；要先给接口补响应模型，工作量单独排。
- 谁同意：A、B（2026-11-03 启动会确认）
- 关联：`backend/app/serial.py`
