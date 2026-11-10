"""SECRET_KEY（A1-28）、STORAGE_SECRET_KEY（A1-48）、STORAGE_CORS_ORIGINS（Issue #73 S5）、SERVICE_TOKEN（A2-06）、OPERATOR_TOKEN（D-115）检查：非开发模式下不能用公开的默认值启动。"""

import os
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent


def import_config(**env: str) -> subprocess.CompletedProcess[str]:
    clean = {
        k: v
        for k, v in os.environ.items()
        if k
        not in (
            "DEV_MODE",
            "SECRET_KEY",
            "STORAGE_SECRET_KEY",
            "STORAGE_CORS_ORIGINS",
            "SERVICE_TOKEN",
            "OPERATOR_TOKEN",
        )
    }
    return subprocess.run(
        [sys.executable, "-c", "import app.config"],
        cwd=BACKEND_DIR,
        # 子进程固定用 UTF-8 输出、这里按 UTF-8 读：中文 Windows 默认 GBK，父进程带 -X utf8 时会解不开报错信息
        env={**clean, "PYTHONUTF8": "1", **env},
        capture_output=True,
        encoding="utf-8",
        check=False,
    )


@pytest.mark.parametrize("secret", [None, "", "dev-only-change-me", "change-me-to-a-long-random-string"])
def test_production_rejects_placeholder_secret(secret: str | None) -> None:
    env = {"DEV_MODE": "0"}
    if secret is not None:
        env["SECRET_KEY"] = secret
    result = import_config(**env)
    assert result.returncode != 0
    assert "SECRET_KEY" in result.stderr


@pytest.mark.parametrize("secret", [None, "", "hysdev-secret"])
def test_production_rejects_placeholder_storage_secret(secret: str | None) -> None:
    env = {"DEV_MODE": "0", "SECRET_KEY": "x" * 40}
    if secret is not None:
        env["STORAGE_SECRET_KEY"] = secret
    result = import_config(**env)
    assert result.returncode != 0
    assert "STORAGE_SECRET_KEY" in result.stderr


PRODUCTION = {"DEV_MODE": "0", "SECRET_KEY": "x" * 40, "STORAGE_SECRET_KEY": "y" * 40}


@pytest.mark.parametrize("origins", [None, "*", "https://h5.example.com,*"])
def test_production_rejects_any_cors_origin(origins: str | None) -> None:
    env = dict(PRODUCTION)
    if origins is not None:
        env["STORAGE_CORS_ORIGINS"] = origins
    result = import_config(**env)
    assert result.returncode != 0
    assert "STORAGE_CORS_ORIGINS" in result.stderr


@pytest.mark.parametrize("token", [None, "", "dev-service-token"])
def test_production_rejects_placeholder_service_token(token: str | None) -> None:
    env = {**PRODUCTION, "STORAGE_CORS_ORIGINS": "https://h5.example.com"}
    if token is not None:
        env["SERVICE_TOKEN"] = token
    result = import_config(**env)
    assert result.returncode != 0
    assert "SERVICE_TOKEN" in result.stderr


@pytest.mark.parametrize("token", [None, "", "dev-operator-token"])
def test_production_rejects_placeholder_operator_token(token: str | None) -> None:
    env = {**PRODUCTION, "STORAGE_CORS_ORIGINS": "https://h5.example.com", "SERVICE_TOKEN": "z" * 40}
    if token is not None:
        env["OPERATOR_TOKEN"] = token
    result = import_config(**env)
    assert result.returncode != 0
    assert "OPERATOR_TOKEN" in result.stderr


def test_production_accepts_real_secret() -> None:
    real = import_config(
        **PRODUCTION, STORAGE_CORS_ORIGINS="https://h5.example.com", SERVICE_TOKEN="z" * 40, OPERATOR_TOKEN="w" * 40
    )
    assert real.returncode == 0, real.stderr


def test_dev_mode_allows_default_secret() -> None:
    assert import_config(DEV_MODE="1").returncode == 0
