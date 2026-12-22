FROM node:24-bookworm-slim AS web
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY config ./config
COPY frontend ./frontend
RUN npm run build

FROM python:3.12-slim-bookworm AS python-deps
COPY --from=ghcr.io/astral-sh/uv:0.13.9 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project --no-cache

FROM python:3.12-bookworm
RUN git --version && useradd --create-home --uid 10001 canopy \
    && install -d -o canopy -g canopy /data
WORKDIR /app
ENV PATH="/app/.venv/bin:$PATH" PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    MAP_DATA_DIR=/data PORT=8000 COOLCANOPY_PRODUCTION=1 GDAL_CACHEMAX=32
COPY --from=python-deps /app/.venv ./.venv
COPY backend ./backend
COPY config ./config
COPY --from=web /app/frontend/dist ./frontend/dist
RUN chmod -R a+rX backend config frontend/dist
USER canopy
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn backend.main:app --host 0.0.0.0 --port \"$PORT\""]
