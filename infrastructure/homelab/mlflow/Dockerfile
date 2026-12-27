# Pinned to the same MLflow version BankML's own code depends on (mlops/pyproject.toml) —
# a tracking-server/client version mismatch is a real source of subtle incompatibility, not
# just a version-hygiene nitpick.
#
# The base is pinned by digest, so a rebuild of the same commit starts from the same files.
FROM python:3.12.16-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76

RUN pip install --no-cache-dir \
    mlflow==3.16.1 \
    psycopg2-binary==2.9.13 \
    azure-storage-blob==12.30.2

EXPOSE 5000
