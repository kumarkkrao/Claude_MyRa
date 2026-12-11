# One image for the API and the worker (Cloud Run services with different commands):
#   API:    node --import tsx apps/api/src/server.ts
#   Worker: node --import tsx apps/worker/src/main.ts
FROM node:22-slim AS deps
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json .npmrc ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY packages/config-engine/package.json packages/config-engine/
COPY packages/db/package.json packages/db/
COPY packages/domain/package.json packages/domain/
COPY packages/test-kit/package.json packages/test-kit/
RUN pnpm install --frozen-lockfile --filter @mera/api... --filter @mera/worker...

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app ./
COPY package.json pnpm-workspace.yaml tsconfig.base.json ./
COPY supabase ./supabase
COPY packages ./packages
COPY apps/api ./apps/api
COPY apps/worker ./apps/worker
USER node
EXPOSE 8080
ENV PORT=8080
CMD ["node", "--import", "tsx", "apps/api/src/server.ts"]
