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
_USE_ICTREK = os.getenv("AI_PROVIDER", "legacy").strip().lower() == "ictrek"
LLM_API_KEY = os.getenv("ICTREK_API_KEY" if _USE_ICTREK else "DEEPSEEK_API_KEY", "").strip()
LLM_BASE_URL = "https://ai.ictrek.com/v1" if _USE_ICTREK else os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
LLM_MODEL = (
    os.getenv("ICTREK_TEXT_MODEL") or os.getenv("ICTREK_MODEL", "glm-5.3/pro")
    if _USE_ICTREK
    else os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
)
# 中台调运营端开放接口（/api/open/*）用的服务令牌，中台配同一个 OPERATOR_TOKEN（D-115）
DEV_OPEN_TOKEN = "dev-operator-token"
OPEN_TOKEN = os.getenv("OPERATOR_TOKEN", DEV_OPEN_TOKEN)
# 运营端调中台内部接口（/api/internal/*）拿居民反馈、AI 真实用量（D-115）：令牌是中台的 SERVICE_TOKEN
HUB_URL = os.getenv("HUB_URL", "http://127.0.0.1:8100")
HUB_TOKEN = os.getenv("HUB_TOKEN", "dev-service-token")
HUB_COMMUNITY = os.getenv("HUB_COMMUNITY", "澍园小区")  # 中台这个社区在运营端里是哪个小区
# 服务商端（/p/）登录验证码：短信只记录不真发，演示环境在页面上直接显示验证码；正式接短信后设 PARTNER_SHOW_CODE=0
PARTNER_SHOW_CODE = os.getenv("PARTNER_SHOW_CODE", "1") == "1"
