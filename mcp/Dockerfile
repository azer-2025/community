# MCP 网关和业务 MCP 服务共用的镜像（deploy/compose/mcp.yml）；哪个容器跑哪个服务由 command 决定。
ARG PYTHON_IMAGE=python:3.12-slim
FROM ${PYTHON_IMAGE}
ARG PIP_INDEX_URL=https://pypi.org/simple
WORKDIR /app/mcp
COPY requirements.txt ./
RUN pip install --no-cache-dir --index-url "${PIP_INDEX_URL}" -r requirements.txt
COPY . ./
# 容器里要听所有地址，别的容器才连得上（默认只听 127.0.0.1，见 mcp/README.md）
ENV MCP_HOST=0.0.0.0
