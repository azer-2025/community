"""前端托管缓存策略（D-249 部署踩过）：index.html 不许被浏览器长期缓存，带哈希的产物可以长缓存。

没有构建产物时（比如 CI 只跑后端测试）这些路由不注册，测试跳过。
"""

import pytest
from fastapi.testclient import TestClient

from app.main import app, cache_headers

c = TestClient(app)
PATHS = {p for p in app.openapi()["paths"]}


def _has(prefix: str) -> bool:
    return any(p.startswith(prefix) for p in PATHS)


@pytest.mark.parametrize("prefix", ["/r/", "/m/"])
def test_index_is_revalidated(prefix):
    if not _has(prefix):
        pytest.skip("没有前端构建产物")
    r = c.get(prefix)
    assert r.status_code == 200
    assert "no-cache" in r.headers.get("cache-control", "")


def test_assets_are_immutable():
    if not _has("/r/"):
        pytest.skip("没有前端构建产物")
    html = c.get("/r/").text
    import re

    m = re.search(r"assets/[A-Za-z0-9_-]+\.js", html)
    if m is None:
        pytest.skip("index.html 里没有 assets 引用")
    r = c.get("/r/" + m.group(0))
    assert r.status_code == 200
    assert "immutable" in r.headers.get("cache-control", "")


def test_cache_headers_by_path():
    """不依赖构建产物：带哈希的 assets 长缓存，其余（index.html、路由回落）每次回源校验。"""
    assert "immutable" in cache_headers("assets/index-abc123.js")["Cache-Control"]
    assert "immutable" in cache_headers("assets/index-abc123.css")["Cache-Control"]
    assert "no-cache" in cache_headers("index.html")["Cache-Control"]
    assert "no-cache" in cache_headers("s/community/events")["Cache-Control"]
