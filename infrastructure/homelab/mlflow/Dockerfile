# Pinned to the same MLflow version BankML's own code depends on (mlops/pyproject.toml) —
# a tracking-server/client version mismatch is a real source of subtle incompatibility, not
# just a version-hygiene nitpick.
#
# The base is pinned by digest, so a rebuild of the same commit starts from the same files.
FROM python:3.12.16-slim@sha256:df5f432ededef71dda688441d1e57f631b2427541ac6cce5cf65da41745d3f76

# Every package has a fixed version and hash, not only the three in requirements.in. With only those
# three fixed, a rebuild took whatever SQLAlchemy was newest, and a new one can stop the server.
COPY requirements.txt /tmp/requirements.txt
RUN pip install --no-cache-dir --require-hashes -r /tmp/requirements.txt

EXPOSE 5000
