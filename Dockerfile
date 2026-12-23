# syntax=docker/dockerfile:1
# Commandery: single-image build. Card data is generated at build time from Forge's GPL card scripts
# (pinned commit), nothing is downloaded at runtime. Runtime image: Node 22 + compiled server/engine/web + generated card data.
#
#   docker build -t commandery .                      # pinned Forge data
#   docker build --build-arg FORGE_REF=master .       # latest Forge data (not reproducible)
#   docker run -p 8080:8080 -v commandery-data:/data commandery

ARG NODE_IMAGE=node:22-bookworm-slim

# ---- 1. Forge card scripts (cached independently of source changes) --------------------------------------------
FROM ${NODE_IMAGE} AS forge
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
# Pinned to the commit the shipped card database was validated against. Bump deliberately (see docs/DEPLOY.md, "Upgrading").
ARG FORGE_REF=0fe10df9469adae50a6645b81e14847445aaefaf
WORKDIR /src
COPY scripts/fetch-forge.sh scripts/fetch-forge.sh
RUN FORGE_REF=${FORGE_REF} FORGE_DIR=/forge bash scripts/fetch-forge.sh

# ---- 2. Build: install, generate card DB, compile, measure coverage ---------------------------------------------
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/carddb/package.json packages/carddb/
COPY packages/engine/package.json packages/engine/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,target=/root/.npm npm ci
COPY packages ./packages
COPY apps ./apps
COPY --from=forge /forge /forge
ENV FORGE_RES=/forge/forge-gui/res
RUN npm run build:cards && npm run build && npm run coverage -w @commandery/engine
# Keep only what the server needs at runtime.
RUN npm prune --omit=dev --workspaces --include-workspace-root \
 && mkdir -p /out/apps/server /out/apps/web /out/data \
 && cp package.json package-lock.json /out/ \
 && cp -a node_modules /out/node_modules \
 && for p in shared engine; do mkdir -p /out/packages/$p && cp -a packages/$p/package.json packages/$p/dist /out/packages/$p/; done \
 && cp -a apps/server/package.json apps/server/dist /out/apps/server/ \
 && cp -a apps/web/dist /out/apps/web/dist \
 && cp -a data/generated /out/data/generated

# ---- 3. Runtime --------------------------------------------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 DATA_DIR=/app/data/generated DB_PATH=/data/commandery.db
WORKDIR /app
COPY --from=build /out /app
COPY deploy/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN mkdir -p /data && chown node:node /data
# The entrypoint fixes /data ownership (hosted volumes are root-owned) and then runs the server as the unprivileged "node" user.
VOLUME ["/data"]
# Commit being deployed, stored with card reports so a report can be replayed on the code it came from.
ARG BUILD_SHA=
ENV BUILD_SHA=${BUILD_SHA}
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
STOPSIGNAL SIGTERM
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "--no-warnings", "apps/server/dist/main.js"]
