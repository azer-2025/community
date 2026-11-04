"""多模态模型（A1-43～A1-47）：阿里云百炼的看图、生图、语音识别，统一超时、重试和用量计量。

- `vision`：看图（qwen3-vl-plus）、文字识别（qwen-vl-ocr）
- `image`：文生图（wan2.2-t2i-flash）、图生图（wanx2.1-imageedit）、人像风格重绘（wanx-style-repaint-v1）、图生视频（wan2.2-i2v-flash）
- `asr`：录音文件转文字（paraformer-v2）
- `client`：调用百炼的公共部分：超时、重试、异步任务轮询、临时文件上传、写用量
- `pricing`：模型单价与费用估算

每次调用都写一条 `ai_call`（`app/models/ai.py`）。命令行：`python -m app.ai.cli --help`。说明见 `docs/ai-models.md`。
"""
