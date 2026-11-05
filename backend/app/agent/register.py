"""命令行把自建的业务 MCP 登记进网关的服务注册表（A2-15），本地联调用。

    cd backend
    python -m app.agent.register hello http://127.0.0.1:8201/mcp                        # 样例服务
    python -m app.agent.register hys-parcels http://127.0.0.1:8210/mcp --title 快递     # 自己新写的服务

连上服务读工具清单存进 McpService 并启用；已登记的服务重新读工具、更新地址。网关只转发登记过的工具，
所以服务加了工具要重跑一次（或在管理后台「MCP 服务」点「刷新工具」）。第三方服务在管理后台接入，不用这个命令。
"""

import argparse
import asyncio

from sqlalchemy import select

from ..db import SessionLocal
from ..models.audit import McpService
from ..services import mcp_registry
from ..services.audit import clashing_tools
from ..timeutil import utcnow


def register(name: str, url: str, title: str, owner: str) -> McpService:
    found = asyncio.run(mcp_registry.probe(url, {}))
    with SessionLocal() as db:
        clash = clashing_tools(db, name, found["tools"])
        if clash:
            raise SystemExit(f"工具名和已登记的服务重复：{'、'.join(clash)}（工具名在全部服务里必须唯一）")
        service = db.scalar(select(McpService).where(McpService.name == name))
        if service is None:
            service = McpService(name=name, owner=owner, kind="builtin")
            db.add(service)
        service.url = url
        service.title = title or service.title or found["server_name"]
        service.summary = service.summary or found["instructions"]
        service.tool_specs = found["tools"]
        service.synced_at = utcnow()
        service.enabled = True
        db.commit()
        db.refresh(service)
        db.expunge(service)
        return service


def main() -> None:
    parser = argparse.ArgumentParser(description="把自建的业务 MCP 登记进网关的服务注册表")
    parser.add_argument("name", help="服务名，如 hys-parcels；智能体令牌的服务范围写的就是它")
    parser.add_argument("url", help="服务地址，如 http://127.0.0.1:8210/mcp")
    parser.add_argument("--title", default="", help="中文名，后台卡片显示它；不填用服务自报的名字")
    parser.add_argument("--owner", default="本地", help="负责人，后台显示")
    args = parser.parse_args()
    try:
        service = register(args.name, args.url, args.title, args.owner)
    except mcp_registry.McpError as e:
        raise SystemExit(str(e)) from e
    tools = "、".join(f"{t['name']}（{t['risk']}）" for t in service.tool_specs) or "无"
    print(f"已登记 {service.name}：{service.url}\n工具：{tools}")


if __name__ == "__main__":
    main()
