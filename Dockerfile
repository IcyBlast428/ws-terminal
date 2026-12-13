ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.server.json tsconfig.frontend.json ./
COPY server/src ./server/src
COPY shared ./shared
COPY frontend ./frontend
COPY scripts ./scripts
COPY public ./public
COPY test ./test
RUN npm run build && npm prune --omit=dev && bash scripts/check-build.sh

FROM ${NODE_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends util-linux bash && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/server/build ./server/build
COPY --from=build /app/public ./public
RUN chmod -R go-w /app
ENV WS_TERMINAL_CONTAINER=1 WS_TERMINAL_HOST=0.0.0.0 WS_TERMINAL_PORT=8002 WS_TERMINAL_CWD=/root
EXPOSE 8002
STOPSIGNAL SIGTERM
CMD ["node", "server/build/index.js"]
