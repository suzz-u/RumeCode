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
  && mkdir -p /data /secrets /runner-secret \
  && chown -R node:node /app /data /secrets /runner-secret

USER node

ENV NODE_ENV=production
ENV RUMECODE_INSTALL_MODE=docker
ENV RUMECODE_API_PORT=18081

EXPOSE 18081

CMD ["pnpm", "--filter", "@rumecode/api", "start"]
