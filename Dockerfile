FROM oven/bun:1 as builder
WORKDIR /app

COPY package.json bun.lock ./
RUN bun install

FROM oven/bun:1
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules

COPY . .

EXPOSE 3000
CMD ["bun", "run", "src/index.ts"]