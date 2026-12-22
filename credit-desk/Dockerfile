# The base is pinned by digest, so a rebuild of the same commit starts from the same files.
FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
# No package runs code of its own at install time.
RUN npm ci --ignore-scripts
COPY . .
RUN npm run build

FROM node:24.24.0-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
# The server and only the packages it uses. The files stay owned by root, so the app cannot
# change its own code.
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# A fixed numeric UID, so the Kubernetes manifest can require runAsNonRoot and verify it.
USER 10001
EXPOSE 3000
CMD ["node", "server.js"]
