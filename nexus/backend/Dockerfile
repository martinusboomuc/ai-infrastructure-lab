# Built from the repository root, so the image can include ai-layer/, which the incident copilot
# runs (docs/decisions/0014): docker build -f nexus/backend/Dockerfile .
# Dockerfile.dockerignore keeps the context to the files listed there.
FROM python:3.12-slim

# The same uv as CI: the lock file's format needs a recent one.
COPY --from=ghcr.io/astral-sh/uv:0.9.25 /uv /uvx /usr/local/bin/

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_NO_CACHE=1

# The path dependency `../../ai-layer` resolves to /ai-layer from /app/backend.
COPY ai-layer/pyproject.toml /ai-layer/pyproject.toml
COPY ai-layer/src/ /ai-layer/src/

WORKDIR /app/backend
COPY nexus/backend/pyproject.toml nexus/backend/uv.lock ./
RUN uv sync --no-dev --locked --no-install-project

COPY nexus/backend/app/ app/

# A fixed numeric UID, so the Kubernetes manifest can require runAsNonRoot and verify it.
RUN useradd --uid 10001 --no-create-home nexus
USER 10001

# The venv's own uvicorn, not `uv run`: uv would try to re-sync the environment at startup, which
# fails on the read-only root filesystem the pod runs with.
CMD ["/app/backend/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
