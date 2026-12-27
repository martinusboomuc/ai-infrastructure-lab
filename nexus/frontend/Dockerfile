# Both bases are pinned by digest, so a rebuild of the same commit starts from the same files.
FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# The official image in its small variant, run as its `nginx` user (uid 101) from the start, with the
# pid and the temporary files in /tmp (nginx-main.conf), so the pod can run as non-root with a
# read-only root filesystem. The small variant leaves out curl, brotli and the XML libraries, which
# NGINX does not use here. It replaced nginxinc/nginx-unprivileged, which had stopped at 1.30.6 while
# 1.30.7 to 1.30.9 brought security fixes. 1.30 is the stable branch.
FROM nginx:1.30.9-alpine-slim@sha256:2192246648c6f5e77d39051cc572201eca0eb006a4bad0347eeab4768415b682
# The base still has zlib 1.3.2, with a critical vulnerability that 1.4 fixes (CVE-2026-4738). Remove
# this line when a newer base brings it.
RUN apk add --no-cache 'zlib>=1.4-r0'
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx-main.conf /etc/nginx/nginx.conf
COPY nginx.conf /etc/nginx/conf.d/default.conf
USER 101
EXPOSE 8080
