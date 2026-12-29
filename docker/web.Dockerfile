FROM node:24-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.30.1

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm install --no-frozen-lockfile \
  && pnpm --filter @rumecode/web build \
  && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV RUMECODE_WEB_PORT=18080
ENV HOSTNAME=0.0.0.0

EXPOSE 18080

CMD ["pnpm", "--filter", "@rumecode/web", "start"]
