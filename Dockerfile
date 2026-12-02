FROM node:22-bookworm-slim
RUN npm install -g @bitwarden/cli@2026.2.0 && npm cache clean --force
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY src ./src
ENV BITWARDENCLI_APPDATA_DIR=/bw NODE_ENV=production
USER 1000:1000
ENTRYPOINT ["node", "/app/src/server.js"]
