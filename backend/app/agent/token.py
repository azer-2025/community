"""命令行签发智能体令牌（和管理后台「审计与计量 → 智能体令牌 → 签发令牌」一样），本地联调用。

    cd backend
    python -m app.agent.token 测试助手 hello              # 智能体名称、允许调用的 MCP 服务（逗号分隔）

完整令牌只打印这一次，设成运行时的环境变量 MCP_GATEWAY_TOKEN（docs/environments.md）。
"""

import argparse

from ..db import SessionLocal
from ..services.audit import issue_client


def main() -> None:
    parser = argparse.ArgumentParser(description="签发智能体令牌")
    parser.add_argument("name", help="智能体名称，审计日志里显示它")
    parser.add_argument("scopes", help="允许调用的 MCP 服务名，逗号分隔，和网关 GATEWAY_SERVICES 里的名字一致")
    args = parser.parse_args()
    with SessionLocal() as db:
        token = issue_client(db, args.name, [s.strip() for s in args.scopes.split(",") if s.strip()])
    print(token)


if __name__ == "__main__":
    main()
