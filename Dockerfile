FROM oven/bun:1 as builder
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install

FROM builder AS test
# vitest mocks only work under node; without it the shebang falls back to bun
COPY --from=node:22-slim /usr/local/bin/node /usr/local/bin/node
COPY . .
RUN bun run typecheck && bun run lint && bun run test

FROM oven/bun:1
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules

COPY . .

EXPOSE 3000
CMD ["bun", "run", "src/index.ts"]