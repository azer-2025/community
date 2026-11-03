"""数据表：一个功能域一个文件（归属见 docs/ownership.md）。

导入本包即把全部表注册到 Base.metadata（迁移和启动检查依赖这一点）。新增功能域只加 models/<域>.py，不改这里。
使用方从具体文件导入，如 `from app.models.tickets import Ticket`。
"""

from ..autoload import submodules

submodules(__name__, __path__)
