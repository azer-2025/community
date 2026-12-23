# 管理后台 + 居民端 + 商户端 + 中台接口打成一个镜像：先构建前端，再由 FastAPI 托管 dist
# 基础镜像和包源可在 .env 里换成国内镜像（见 .env.example），不填就用官方源
ARG NODE_IMAGE=node:22-alpine
ARG PYTHON_IMAGE=python:3.12-slim

FROM ${NODE_IMAGE} AS admin
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /src
COPY web/admin/package.json web/admin/package-lock.json ./
RUN npm ci --registry="${NPM_REGISTRY}"
COPY web/admin/ ./
RUN npm run build

FROM ${NODE_IMAGE} AS resident
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /src
COPY web/resident/package.json web/resident/package-lock.json ./
RUN npm ci --registry="${NPM_REGISTRY}"
COPY web/resident/ ./
RUN npm run build

FROM ${NODE_IMAGE} AS merchant
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /src
COPY web/merchant/package.json web/merchant/package-lock.json ./
RUN npm ci --registry="${NPM_REGISTRY}"
COPY web/merchant/ ./
RUN npm run build

FROM ${NODE_IMAGE} AS merchant-admin
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /src
COPY web/merchant-admin/package.json web/merchant-admin/package-lock.json ./
RUN npm ci --registry="${NPM_REGISTRY}"
COPY web/merchant-admin/ ./
RUN npm run build

FROM ${PYTHON_IMAGE}
ARG PIP_INDEX_URL=https://pypi.org/simple
# Debian 包源，国内服务器填阿里云等镜像（如 http://mirrors.aliyun.com），不填用官方源
ARG APT_MIRROR=
# 思源黑体、宋体（fonts-noto-cjk）：作品上的「AI 生成」标识和贺卡的字（A2-63、B3-31），app/ai/label.py 按 FONT_DIR 找
RUN if [ -n "$APT_MIRROR" ]; then sed -i "s|http://deb.debian.org|$APT_MIRROR|g" /etc/apt/sources.list.d/debian.sources; fi \
  && apt-get update && apt-get install -y --no-install-recommends fonts-noto-cjk \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir --index-url "${PIP_INDEX_URL}" -r requirements.txt
COPY backend/ ./
# 智能体定义、绘画风格、FAQ 知识库在 agents/，中台按 AGENTS_DIR=/app/agents 读
COPY agents/ /app/agents/
# 首批政策 Excel：惠民政策的演示数据（seed/policy.py）和问答评测（app.agent.policy eval）按 /app/docs/policy-data 读（D-231）
COPY docs/policy-data/ /app/docs/policy-data/
COPY --from=admin /src/dist /app/web/admin/dist
COPY --from=resident /src/dist /app/web/resident/dist
COPY --from=merchant /src/dist /app/web/merchant/dist
COPY --from=merchant-admin /src/dist /app/web/merchant-admin/dist
ENV ADMIN_DIST=/app/web/admin/dist RESIDENT_DIST=/app/web/resident/dist MERCHANT_DIST=/app/web/merchant/dist \
    MERCHANT_ADMIN_DIST=/app/web/merchant-admin/dist
EXPOSE 8100
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8100/api/health', timeout=2)"
# 先把数据库迁移到最新再起服务；迁移失败容器直接退出，不会带着旧表结构运行
CMD ["sh", "-c", "python -m alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8100"]
