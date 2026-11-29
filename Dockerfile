# syntax=docker/dockerfile:1.7

# =====================================================================
# Heartbeat — image web (Astro SSR) et image worker (Node/TS)
# Build : docker build --target web -t heartbeat-web .
#         docker build --target worker -t heartbeat-worker .
# =====================================================================

FROM node:22-alpine AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
COPY worker/package.json worker/package.json
RUN npm ci --no-audit --no-fund

FROM deps AS build
COPY astro.config.mjs tsconfig.json tsconfig.test.json vitest.config.ts ./
COPY src ./src
COPY shared ./shared
COPY public ./public
COPY worker ./worker
COPY supabase ./supabase
COPY scripts ./scripts
RUN npm run build

# ---------------------------------------------------------------------
# Image web — Astro SSR standalone
# ---------------------------------------------------------------------
FROM node:22-alpine AS web
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4321 \
    HOST=0.0.0.0
RUN apk add --no-cache curl
COPY package.json package-lock.json ./
COPY worker/package.json worker/package.json
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN mkdir -p /app/.astro/sessions && chown -R node:node /app/.astro
USER node
EXPOSE 4321
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4321/api/health || exit 1
CMD ["node", "./dist/server/entry.mjs"]

# ---------------------------------------------------------------------
# Image worker — bundle esbuild + pg uniquement
# ---------------------------------------------------------------------
FROM node:22-alpine AS worker
WORKDIR /app
ENV NODE_ENV=production
COPY worker/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund --no-package-lock && npm cache clean --force
COPY --from=build /app/worker/dist ./dist
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/supabase ./supabase
USER node
CMD ["node", "dist/index.js"]
