# D-009 推理模型用 DeepSeek API 的 deepseek-chat

- 日期：2026-11-03
- 决定：智能体的推理模型调用 DeepSeek API，模型用 `deepseek-chat`（非思考模式），不用 `deepseek-reasoner`。
- 理由：没有 GPU，先用已备案模型的 API；客服对话和调用工具要响应快，`deepseek-chat` 比思考模式快、价格低。
- 谁同意：A、B
- 2026-11-03 补记（A1-26，接入时实测，待 B 确认）：
  - 模型名改用 `deepseek-flash`（DeepSeek-V4.1-Flash）。DeepSeek 现在的官方文档只列 `deepseek-flash`、`deepseek-v4-pro` 两个模型，`deepseek-chat` 已不在文档里，调用时实际转到 `deepseek-flash`；为免旧名哪天下线，配置里直接写新名（环境变量 `DEEPSEEK_MODEL` 可改）。
  - 非思考模式：`deepseek-flash` 默认先思考再答，请求里带 `"thinking": {"type": "disabled"}` 关掉。实测同一道题关掉后 1.3 秒、不产生思考 token，开着 2.1 秒、多 55 个思考 token。工具调用正常（约 1 秒返回一次调用）。
  - 单价（2026-11-03 官网，元 / 百万 token）：输入缓存命中 0.02、未命中 1、输出 4（空闲时段）；北京时间工作日 9:00–12:00、14:00–18:00 为高峰，价格翻倍。
  - 限流：并发 2500（`deepseek-flash`），没有按分钟的调用次数限制；智能体自己的调用上限由网关限流（A2-20）和运行时的轮数上限控制。
  - 账户为预付费，接入时余额 3.44 元，由 A 充值。
- 关联：A1-11、A1-26、`docs/architecture.md`「模型」、`backend/app/agent/llm.py`
