# 管理后台 + 中台接口打成一个镜像：先构建前端，再由 FastAPI 托管 dist
FROM node:22-alpine AS admin
WORKDIR /src
COPY web/admin/package.json web/admin/package-lock.json ./
RUN npm ci
COPY web/admin/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app/backend
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=admin /src/dist /app/web/admin/dist
ENV ADMIN_DIST=/app/web/admin/dist
EXPOSE 8100
# 先把数据库迁移到最新再起服务；迁移失败容器直接退出，不会带着旧表结构运行
CMD ["sh", "-c", "python -m alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8100"]
