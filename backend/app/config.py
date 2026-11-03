import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BASE_DIR.parent

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'data' / 'community.db'}")
TOKEN_TTL_HOURS = int(os.getenv("TOKEN_TTL_HOURS", "12"))
# 开发模式：启动时灌入演示数据，并开放 /api/dev/* 模拟接口（呼救、转人工）。生产环境必须关掉。
DEV_MODE = os.getenv("DEV_MODE", "1") == "1"

# 后台登录令牌的签名密钥。开发默认值是公开的，非开发模式下必须在 .env 里换掉（A1-28）。
DEV_SECRET_KEY = "dev-only-change-me"
SECRET_KEY = os.getenv("SECRET_KEY", DEV_SECRET_KEY)
PLACEHOLDER_SECRET_KEYS = {"", DEV_SECRET_KEY, "change-me-to-a-long-random-string"}  # 后者是 .env.example 里的
if not DEV_MODE and SECRET_KEY in PLACEHOLDER_SECRET_KEYS:
    raise RuntimeError("DEV_MODE=0 时必须在 .env 里把 SECRET_KEY 设成随机长字符串，不能留空或用示例值")
ADMIN_DIST = Path(os.getenv("ADMIN_DIST", str(REPO_DIR / "web" / "admin" / "dist")))

# 智能体运行时（D-013）。密钥只放环境变量，不进仓库（A1-28）。
AGENTS_DIR = Path(os.getenv("AGENTS_DIR", str(REPO_DIR / "agents")))
DEEPSEEK_API_KEY = os.getenv("DEEPSEEK_API_KEY", "")
DEEPSEEK_BASE_URL = os.getenv("DEEPSEEK_BASE_URL", "https://api.deepseek.com")
DEEPSEEK_MODEL = os.getenv("DEEPSEEK_MODEL", "deepseek-flash")  # D-009
MCP_GATEWAY_URL = os.getenv("MCP_GATEWAY_URL", "http://127.0.0.1:8200/mcp")
MCP_GATEWAY_TOKEN = os.getenv("MCP_GATEWAY_TOKEN", "")  # 网关令牌鉴权在 A2-13 做，现在可不填
AGENT_MAX_TURNS = int(os.getenv("AGENT_MAX_TURNS", "6"))  # 每句话最多调几次模型
AGENT_TIMEOUT_SECONDS = float(os.getenv("AGENT_TIMEOUT_SECONDS", "60"))  # 每句话的总时限

# 知识库检索：阿里云百炼（D-010）。向量维度是表结构的一部分，见 models.EMBEDDING_DIM。
DASHSCOPE_API_KEY = os.getenv("DASHSCOPE_API_KEY", "")
DASHSCOPE_BASE_URL = os.getenv("DASHSCOPE_BASE_URL", "https://dashscope.aliyuncs.com")
EMBEDDING_MODEL = os.getenv("EMBEDDING_MODEL", "text-embedding-v4")
RERANK_MODEL = os.getenv("RERANK_MODEL", "qwen3-rerank")
