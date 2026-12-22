# Built from the repository root (see galaxy/docker-compose.yml): the server imports the API
# contract from plugin/src/galaxy-protocol.ts, and the website also imports plugin/src/workflows.ts.

# 1. The website: vite build → galaxy/web/dist.
FROM node:24-alpine AS web
WORKDIR /repo/galaxy
COPY galaxy/package.json galaxy/package-lock.json ./
COPY galaxy/server/package.json server/
COPY galaxy/web/package.json web/
RUN npm ci --workspace web --include-workspace-root=false
COPY galaxy/tsconfig.base.json ./
COPY galaxy/web/index.html galaxy/web/vite.config.ts galaxy/web/tsconfig.json web/
COPY galaxy/web/src web/src
COPY galaxy/web/public web/public
COPY plugin/src/galaxy-protocol.ts plugin/src/workflows.ts /repo/plugin/src/
RUN npm run build -w web

# 2. The server, serving the built website on the API's origin.
FROM node:24-alpine

WORKDIR /repo/galaxy
COPY galaxy/package.json galaxy/package-lock.json ./
COPY galaxy/server/package.json server/
COPY galaxy/web/package.json web/
RUN npm ci --omit=dev --workspace server --include-workspace-root=false

COPY galaxy/tsconfig.base.json ./
COPY galaxy/server/tsconfig.json server/
COPY galaxy/server/src server/src
COPY plugin/src/galaxy-protocol.ts /repo/plugin/src/galaxy-protocol.ts
COPY --from=web /repo/galaxy/web/dist /repo/galaxy/web/dist

WORKDIR /repo/galaxy/server
ENV NODE_ENV=production PORT=8787
EXPOSE 8787
# tsx resolves the "@protocol" path alias from tsconfig.json.
CMD ["node", "--import", "tsx", "src/main.ts"]
