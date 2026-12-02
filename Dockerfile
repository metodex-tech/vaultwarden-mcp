# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim

ARG BW_CLI_VERSION=2026.2.0
LABEL org.opencontainers.image.title="vaultwarden-mcp" \
      org.opencontainers.image.description="Security-first MCP server for Bitwarden/Vaultwarden" \
      org.opencontainers.image.source="https://github.com/metodex-tech/vaultwarden-mcp" \
      org.opencontainers.image.licenses="MIT" \
      io.modelcontextprotocol.server.name="io.github.metodex-tech/vaultwarden-mcp"

RUN npm install -g @bitwarden/cli@${BW_CLI_VERSION} && npm cache clean --force

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src

# bw needs a writable app-data dir even for `bw --version`. Pre-create the
# default (/bw) and /data owned by uid 1000 so the image works without mounts
# and named volumes inherit the right owner.
RUN mkdir -p /bw /data && chown 1000:1000 /bw /data && chmod 700 /bw /data

ENV BITWARDENCLI_APPDATA_DIR=/bw \
    NODE_ENV=production
USER 1000:1000

# Default: stdio MCP server (`docker run -i --rm ...`).
# HTTP: pass `serve --http` (see docker-compose.yml).
# SSH-stdio deployments may keep the container idle and run
# `docker exec -i <container> node /app/src/server.js` per connection.
EXPOSE 3000
ENTRYPOINT ["node", "/app/src/cli.js"]
CMD ["serve"]
