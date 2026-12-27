# pg_dump has to match the server's major version, so the backup image is the server's own image
# plus curl for the upload and the Pushgateway push. Change it together with docker-compose.yml.
FROM postgres:16.15-alpine3.24@sha256:3c5c8892d184f738f4fe282d14ddaa613a38f00f4189d2d94725ebe6f2909ddb

RUN apk add --no-cache curl

COPY backup.sh /usr/local/bin/backup.sh

USER postgres

ENTRYPOINT ["/bin/sh", "/usr/local/bin/backup.sh"]
