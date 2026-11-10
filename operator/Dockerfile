# 运营端（D-211）：先构建前端，再由运营端后端托管 dist，单端口 8300。和中台一样，基础镜像和包源可在 .env 里换国内源
ARG NODE_IMAGE=node:22-alpine
ARG PYTHON_IMAGE=python:3.12-slim

FROM ${NODE_IMAGE} AS web
ARG NPM_REGISTRY=https://registry.npmjs.org/
WORKDIR /src
COPY web/package.json web/package-lock.json ./
RUN npm ci --registry="${NPM_REGISTRY}"
COPY web/ ./
RUN npm run build

FROM ${PYTHON_IMAGE}
ARG PIP_INDEX_URL=https://pypi.org/simple
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir --index-url "${PIP_INDEX_URL}" -r requirements.txt
COPY backend/ ./
COPY --from=web /src/dist /app/web/dist
EXPOSE 8300
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8300/api/health', timeout=2)"
# 空库第一次启动会按时间回放生成演示数据，要几十秒
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8300"]
