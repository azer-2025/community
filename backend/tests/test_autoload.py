"""按功能域分文件的自动加载：接口自动注册、开发接口只在开发模式挂载、演示数据按依赖排序。"""

import os
import subprocess
import sys
from pathlib import Path
from types import ModuleType

import pytest

from app import routers
from app.autoload import submodules
from app.main import INTERNAL_PREFIX, app
from app.seed import ordered

BACKEND_DIR = Path(__file__).resolve().parent.parent


def paths() -> set[str]:
    return set(app.openapi()["paths"])


def test_every_router_module_is_mounted():
    mounted = paths()
    for module in submodules(routers.__name__, routers.__path__):
        prefixes = [r.prefix for r in [getattr(module, "router", None)] if r is not None]
        prefixes += [INTERNAL_PREFIX + r.prefix for r in [getattr(module, "internal", None)] if r is not None]
        assert prefixes, f"{module.__name__} 里没有 router 也没有 internal"
        for prefix in prefixes:
            assert any(p.startswith(prefix + "/") or p == prefix for p in mounted), (
                f"{module.__name__} 的 {prefix} 没有挂载"
            )


def test_dev_routes_only_in_dev_mode():
    assert any(p.startswith("/api/dev/") for p in paths())  # conftest 设了 DEV_MODE=1
    code = "from app.main import app; print(any(p.startswith('/api/dev/') for p in app.openapi()['paths']))"
    env = {
        **os.environ,
        "DEV_MODE": "0",
        "SECRET_KEY": "x" * 40,
        "STORAGE_SECRET_KEY": "y" * 40,
        "STORAGE_CORS_ORIGINS": "https://h5.example.com",
        "SERVICE_TOKEN": "z" * 40,
        "OPERATOR_TOKEN": "w" * 40,
    }
    env["PYTHONUTF8"] = "1"  # 子进程按 UTF-8 输出，和下面的 encoding 一致（中文 Windows 默认 GBK）
    out = subprocess.run([sys.executable, "-c", code], cwd=BACKEND_DIR, env=env, capture_output=True, encoding="utf-8")
    assert out.returncode == 0, out.stderr
    assert out.stdout.strip() == "False"


def fake(name: str, *requires: str) -> ModuleType:
    module = ModuleType(f"app.seed.{name}")
    module.REQUIRES = requires
    return module


def test_seed_order_follows_requires():
    mods = [fake("tickets", "houses", "workers"), fake("workers"), fake("audit", "houses"), fake("houses")]
    assert [m.__name__.rsplit(".", 1)[1] for m in ordered(mods)] == ["houses", "audit", "workers", "tickets"]


def test_seed_order_rejects_cycle_and_unknown():
    with pytest.raises(RuntimeError, match="成环"):
        ordered([fake("a", "b"), fake("b", "a")])
    with pytest.raises(RuntimeError, match="不存在"):
        ordered([fake("a", "nope")])
