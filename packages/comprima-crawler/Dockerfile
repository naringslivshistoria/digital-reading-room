FROM node:20 AS builder
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.17.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM node:20-alpine AS runner

# Install pnpm
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@10.17.0 --activate
RUN apk add libc6-compat

COPY . .
COPY --from=builder /app/node_modules ./node_modules

CMD ["pnpm", "run", "start2"]
