FROM node:24-bookworm-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
RUN corepack enable

WORKDIR /app
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/plugin-sdk/package.json ./packages/plugin-sdk/
COPY apps/server/package.json apps/server/.env.schema ./apps/server/
COPY apps/web/package.json ./apps/web/

RUN pnpm install --frozen-lockfile

COPY . .
RUN pnpm build

FROM node:24-bookworm-slim AS runner

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    fd-find \
    git \
    jq \
    python3 \
    ripgrep \
    tini \
    && rm -rf /var/lib/apt/lists/* \
    && ln -s /usr/bin/fdfind /usr/local/bin/fd || true

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/data
ENV WEB_DIST_DIR=/app/apps/web/dist
ENV PI_CODING_AGENT_DIR=/data/brain/.pi
ENV PATH="/data/tools/bin:$PATH"

WORKDIR /app
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/plugin-sdk ./packages/plugin-sdk
COPY --from=builder --chown=node:node /app/apps/server/package.json /app/apps/server/.env.schema ./apps/server/
COPY --from=builder --chown=node:node /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=builder --chown=node:node /app/apps/server/dist ./apps/server/dist
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /data/brain /data/secrets /data/workspaces/inbox /data/workspaces/artifacts /data/workspaces/repos /data/tools/bin \
    && chmod 700 /data/secrets \
    && chown -R node:node /data

USER node
WORKDIR /app/apps/server
EXPOSE 3000
VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/healthz || exit 1

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/index.js"]
