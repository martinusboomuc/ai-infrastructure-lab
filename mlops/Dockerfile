# Serving image for the BankML Credit Risk FastAPI app (ROADMAP Phase 4).
#
# Build context is mlops/ (see .dockerignore) — `docker build -f mlops/Dockerfile mlops` from
# the repo root, or `docker build .` from inside mlops/. This image serves only; it does not
# ingest data, train, or need BANKML_DATA_ROOT to point at raw Home Credit data — it needs
# AZURE_STORAGE_ACCOUNT_URL to read the published models (ADR-0030), and a writable path for the
# prediction log (BANKML_PREDICTION_LOG_DIR).

FROM python:3.12-slim AS base

# LightGBM's compiled extension links against libgomp (GNU OpenMP) at import time — absent from
# the slim base image, and invisible until a real LightGBM model is actually loaded, not just
# imported at build time (nothing in the build or test steps loads a trained model).
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir uv

WORKDIR /app

# Compile the packages at build time. Without it every cold start compiles them again.
ENV UV_COMPILE_BYTECODE=1

# Dependencies first, separate from source, so an app-code-only change doesn't invalidate uv's
# resolved layer.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-install-project --no-dev

COPY src/ src/
COPY configs/ configs/
RUN uv sync --locked --no-dev && .venv/bin/python -m compileall -q src

ENV PATH="/app/.venv/bin:$PATH" \
    BANKML_PREDICTION_LOG_DIR=/data/predictions \
    BANKML_EXPLANATION_LOG_DIR=/data/explanations

# /app stays owned by root: the app only reads it, and changing the owner would store the whole
# Python environment a second time in a new layer.
RUN mkdir -p /data/predictions /data/explanations && useradd --create-home --uid 1000 bankml \
    && chown -R bankml:bankml /data
USER bankml

EXPOSE 8000

CMD ["uvicorn", "bankml.serving.app:app", "--host", "0.0.0.0", "--port", "8000"]
