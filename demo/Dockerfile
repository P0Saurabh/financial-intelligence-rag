# Public read-only demo: the API and the web pages in one small service.
# Build from the repository root: docker build -f demo/Dockerfile .
FROM node:22-alpine AS pages
WORKDIR /app
COPY frontend/package*.json ./
RUN npm ci
COPY frontend ./
# The demo has no operator console, and a static export cannot use middleware.
RUN rm -rf src/middleware.ts src/app/admin
ENV STATIC_EXPORT=1 NEXT_PUBLIC_API_BASE_URL=""
RUN npm run build

FROM python:3.12-slim
WORKDIR /app
COPY backend /app/backend
RUN pip install --no-cache-dir /app/backend && useradd --create-home app
COPY --from=pages /app/out /app/site
# Public filings only. The build stops here if the database has not been prepared.
COPY --chown=app:app demo/metadata.db /app/demo/metadata.db
RUN chown app:app /app/demo
ENV PYTHONPATH=/app/backend PYTHONUNBUFFERED=1 \
    APP_ENV=production PUBLIC_READONLY_DEMO=true ENABLE_ADMIN_ENDPOINTS=false SAAS_MODE=false \
    ENABLE_DENSE=false ENABLE_LANGGRAPH=false ENABLE_CROSS_ENCODER=false \
    CORS_ORIGINS="" STATIC_DIR=/app/site DATABASE_URL=sqlite:////app/demo/metadata.db FORWARDED_ALLOW_IPS='*' PORT=10000
USER app
EXPOSE 10000
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port $PORT"]
