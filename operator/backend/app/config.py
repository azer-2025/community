"""配置：都从环境变量读，本机不设也能跑（演示用）。"""

import os
from pathlib import Path

BASE = Path(__file__).resolve().parent.parent
DATA_DIR = BASE / "data"
DATA_DIR.mkdir(exist_ok=True)
DATABASE_URL = os.getenv("OPERATOR_DB", f"sqlite:///{DATA_DIR / 'operator.db'}")
SECRET_KEY = os.getenv("OPERATOR_SECRET", "dev-only-operator-secret")
WEB_DIST = BASE.parent / "web" / "dist"
# 配了就用模型回答（OpenAI 兼容接口）；不配时测试面板和 AI 助手用检索 + 规则
LLM_API_KEY = os.getenv("DEEPSEEK_API_KEY", "")
LLM_BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
LLM_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
