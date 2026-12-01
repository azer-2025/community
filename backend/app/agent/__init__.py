"""智能体运行时（D-013）。

- `definition.py`：读 `agents/<智能体>/` 下的 `agent.toml`（名字、可用工具）和 `prompt.md`（提示词）。
- `llm.py`：调推理模型（OpenAI 兼容中转，D-009）。
- `tools.py`：连 MCP 网关，把 MCP 工具转成模型的工具定义、把工具结果转成文字交回模型。
- `runtime.py`：对话循环——模型要调工具就经网关执行、结果交回模型，直到给出答复；有轮数和超时上限。
- `chat.py`：本机调试命令，`python -m app.agent.chat <智能体>`，打印每步模型、工具调用与耗时（A2-22）。
- `token.py`：本地联调签智能体令牌，`python -m app.agent.token <名称> <服务>`。
"""
