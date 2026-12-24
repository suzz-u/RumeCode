FROM node:24-bookworm-slim

WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap ca-certificates git python3 make g++ \
  && rm -rf /var/lib/apt/lists/* \
  && npm install -g pnpm@12.30.1

COPY package.json pnpm-workspace.yaml tsconfig.base.json tsconfig.json ./
COPY apps ./apps
COPY packages ./packages

RUN pnpm install --no-frozen-lockfile \
  && mkdir -p /workspace /runner-secret \
  && chown -R node:node /app /workspace /runner-secret

USER node

ENV NODE_ENV=production
ENV RUMECODE_RUNNER_PORT=18082
ENV RUMECODE_WORKSPACE_ROOT=/workspace
ENV HOME=/tmp

EXPOSE 18082

CMD ["pnpm", "--filter", "@rumecode/runner", "start"]
