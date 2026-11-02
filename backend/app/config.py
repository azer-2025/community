import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
REPO_DIR = BASE_DIR.parent

DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{BASE_DIR / 'data' / 'community.db'}")
SECRET_KEY = os.getenv("SECRET_KEY", "dev-only-change-me")
TOKEN_TTL_HOURS = int(os.getenv("TOKEN_TTL_HOURS", "12"))
# 开发模式：启动时灌入演示数据，并开放 /api/dev/* 模拟接口（呼救、转人工）。生产环境必须关掉。
DEV_MODE = os.getenv("DEV_MODE", "1") == "1"
ADMIN_DIST = Path(os.getenv("ADMIN_DIST", str(REPO_DIR / "web" / "admin" / "dist")))
