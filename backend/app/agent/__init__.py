"""智能体运行时（D-013）。

- `definition.py`：读 `agents/<智能体>/` 下的 `agent.toml`（名字、可用工具）和 `prompt.md`（提示词）。
- `llm.py`：调推理模型（DeepSeek，D-009）。
- `tools.py`：连 MCP 网关，把 MCP 工具转成模型的工具定义、把工具结果转成文字交回模型。
- `runtime.py`：对话循环——模型要调工具就经网关执行、结果交回模型，直到给出答复；有轮数和超时上限。
- `cli.py`：命令行对话，`python -m app.agent.cli <智能体>`。
"""
