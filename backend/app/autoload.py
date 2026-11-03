"""按功能域分文件的包（models、routers、seed）用它自动加载全部子模块：新增一个域只加文件，不改任何公共文件。

以下划线开头的模块（如 seed/_common.py）是包内工具，不当作功能域加载。
"""

import importlib
import pkgutil
from types import ModuleType


def submodules(package: str, path: list[str]) -> list[ModuleType]:
    """导入并返回包下全部功能域模块，按模块名排序，结果与文件系统遍历顺序无关。"""
    names = sorted(m.name for m in pkgutil.iter_modules(path) if not m.name.startswith("_"))
    return [importlib.import_module(f"{package}.{name}") for name in names]
