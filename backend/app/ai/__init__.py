"""多模态能力（A1-43～A1-47）：看图、文字识别、文生图走 OpenAI 兼容中转（`AI_*` 配置）；
图生图、人像风格重绘、图生视频、语音识别仍用阿里云百炼（`DASHSCOPE_API_KEY`）。

- `relay`：中转的同步调用（看图、生图），协议、超时、重试在这里
- `vision`：看图（`AI_VISION_MODEL`）、文字识别（`AI_OCR_MODEL`）
- `image`：文生图走中转的 Images API；图生图、人像风格重绘、图生视频仍是万相异步任务
- `asr`：录音文件转文字（`paraformer-v2`）
- `client`：百炼调用的公共部分：超时、重试、异步任务轮询、临时文件上传、写用量
- `pricing`：模型单价与费用估算

每次调用都写一条 `ai_call`（`app/models/ai.py`）。命令行：`python -m app.ai.cli --help`。说明见 `docs/ai-models.md`。
"""
