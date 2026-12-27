# Two images from one source (ADR-0031). The build context is mlops/ (see .dockerignore):
#
#   docker build --target serving .   the BankML API, with only the packages it needs to answer
#   docker build --target jobs .      the daily jobs on k3s, with the training packages as well
#
# Neither trains or reads raw data. The API reads the published models from Blob (ADR-0030), so it
# needs AZURE_STORAGE_ACCOUNT_URL and a writable path for its logs.

# The base is pinned by digest, so a rebuild of the same commit starts from the same files.
FROM python:3.12.16-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76 AS base

# LightGBM's compiled extension links against libgomp (GNU OpenMP) at import time — absent from
# the slim base image, and invisible until a real LightGBM model is actually loaded, not just
# imported at build time.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# /app stays owned by root: the app only reads it.
RUN mkdir -p /data/predictions /data/explanations && useradd --create-home --uid 1000 bankml \
    && chown -R bankml:bankml /data

ENV PATH="/app/.venv/bin:$PATH" \
    BANKML_PREDICTION_LOG_DIR=/data/predictions \
    BANKML_EXPLANATION_LOG_DIR=/data/explanations


# uv and its cache stay in the build stages.
FROM base AS build

RUN pip install --no-cache-dir uv==0.9.25

# Compile the packages at build time. Without it every cold start compiles them again.
ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_NO_CACHE=1 \
    UV_PYTHON_DOWNLOADS=never

COPY pyproject.toml uv.lock ./


FROM build AS build-serving
RUN uv sync --locked --no-install-project --no-default-groups
COPY src/ src/
COPY configs/ configs/
RUN uv sync --locked --no-default-groups && .venv/bin/python -m compileall -q src


FROM build AS build-jobs
RUN uv sync --locked --no-install-project --no-dev
COPY src/ src/
COPY configs/ configs/
RUN uv sync --locked --no-dev && .venv/bin/python -m compileall -q src


FROM base AS jobs
COPY --from=build-jobs /app /app
USER bankml


# Last, so that a build without --target gives the API.
FROM base AS serving
COPY --from=build-serving /app /app
USER bankml
EXPOSE 8000
CMD ["uvicorn", "bankml.serving.app:app", "--host", "0.0.0.0", "--port", "8000"]
