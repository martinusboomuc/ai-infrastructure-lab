# Both bases are pinned by digest, so a rebuild of the same commit starts from the same files.
FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# NGINX's own unprivileged build: it runs as uid 101 from the start and keeps its pid and
# temporary files in /tmp, so the pod can run as non-root with a read-only root filesystem. The
# stock image starts as root to bind port 80. 1.30 is the current stable branch; 1.27, used
# before, no longer gets fixes.
FROM nginxinc/nginx-unprivileged:1.30.6-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03
COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 8080
