FROM oven/bun:1 AS builder
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM builder AS test
# vitest mocks only work under node; without it the shebang falls back to bun
COPY --from=node:22-slim /usr/local/bin/node /usr/local/bin/node
COPY . .
RUN bun run typecheck && bun run lint && bun run test

FROM oven/bun:1 AS deps-prod
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --production --frozen-lockfile

FROM oven/bun:1
WORKDIR /app

# Secure cookies and the info log level depend on it; a missing value would mean development
ENV NODE_ENV=production

COPY --from=deps-prod /app/node_modules ./node_modules

COPY package.json tsconfig.json ./
COPY src ./src
COPY docs/openapi.yaml ./docs/

# The process needs no root; a bind-mounted logs directory has to belong to uid 1000 on the host
RUN mkdir -p logs && chown bun:bun logs
USER bun

EXPOSE 3000
CMD ["bun", "run", "src/index.ts"]