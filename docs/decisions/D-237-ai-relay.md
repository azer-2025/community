# D-237 推理模型统一走 OpenAI 兼容中转（Responses API，可切 Chat Completions）

- 日期：2026-11-30
- 决定：
  - 智能体推理从「直连 DeepSeek API」改成走**一个 OpenAI 兼容中转**：`AI_BASE_URL`（默认 `http://192.168.10.123:31000/v1`）、`AI_MODEL`（默认 `registered/DeepSeek-V4.1-Flash-1017`）、`AI_API_KEY`（只从环境变量读，不进仓库），中台和运营端共用这一套。
  - 协议由 `AI_PROTOCOL` 选：`responses` = OpenAI Responses API（`POST {base}/responses`，默认，用户给的协议）；`chat` = Chat Completions（`POST {base}/chat/completions`）。中转不认配置的协议（404 / 405）时自动换另一个再试一次，两个都不通才报错。
  - 中台内部对上层仍只暴露 chat 格式的 messages / tools / assistant 消息（`backend/app/agent/llm.py` 里做两种协议的互转），智能体运行时、各服务的 `_complete`、测试里的假模型都不用改。
  - 老的 `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` 环境变量和 `config.DEEPSEEK_*` 名字保留为回退（值就是上面三个），已有部署不填新变量也能跑。
  - 百炼（`DASHSCOPE_API_KEY`）继续管图生图（修复/上色/证件照）、人像风格重绘、图生视频、录音转文字、知识库嵌入和重排序——这些能力这次没有对应中转模型名。
  - **看图、文字识别、文生图也走这个中转**（用户 2026-11-30 指出该模型也能看图生图）：新增 `backend/app/ai/relay.py`，看图/文字识别走 Responses API 或 Chat Completions（图片以 `image_url` data URI 放进消息），文生图走 OpenAI Images API `POST {AI_BASE_URL}/images/generations`；模型名默认同 `AI_MODEL`，可用 `AI_VISION_MODEL` / `AI_OCR_MODEL` / `AI_IMAGE_MODEL` 单独指定。中转回 `b64_json` 时转成 `data:` 地址，`ai/client.download` 直接解码。
- 理由：
  - 用户 2026-11-30 要求把项目里涉及 AI 的模型调用改成这个中转（地址、密钥、协议、模型名由用户提供），统一入口后换模型只改环境变量。
  - Responses API 和 Chat Completions 都是 OpenAI 协议族；两种都实现、自动回落，是为了避免中转实际只支持其中一种时整个项目不能说话，同时把「到底用哪种」留给环境变量，而不是写死在代码里。
  - 协议互转放在 `agent/llm.py` 一处，运行时和各服务不用感知协议差异；测试里假模型按 chat 格式写（`tests/conftest.py` 固定 `AI_PROTOCOL=chat`），两种协议各有单测（`tests/test_llm_relay.py`）。
- 没选：
  - 只把 `DEEPSEEK_BASE_URL` 的默认值改成中转地址、继续走 `/chat/completions`（用户给的协议是 OpenAI Response，且中转可能不认 chat 端点）；
  - 在运行时里直接写 Responses API（各服务、评测脚本、假模型都要跟着改，协议再换一次就是全仓改动）；
  - 把密钥写进代码或 `.env.example`（违反 A1-28，secret-scan 会红叉；密钥只放本机用户环境变量和服务器 `.env`）。
- 谁同意：用户（2026-11-30 要求）；A 实施，B 审
- 关联：`backend/app/config.py`、`backend/app/agent/llm.py`、`backend/app/agent/evalrun.py`、`backend/app/ai/relay.py`、`backend/app/ai/vision.py`、`backend/app/ai/image.py`、`backend/app/ai/client.py`、`backend/app/ai/pricing.py`、各路由里「有没有配模型」的检查、`operator/backend/app/config.py`、`operator/backend/app/services.py`、`deploy/compose/operator.yml`、`.env.example`、`docs/environments.md`、`docs/ai-models.md`、`docs/architecture.md`、`backend/tests/test_llm_relay.py`、`backend/tests/test_ai.py`；取代 D-009 里「推理用 DeepSeek API」的选型部分
