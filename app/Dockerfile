# Shared base stage
FROM node:22-alpine AS base
WORKDIR /app
COPY package*.json ./

# Full build stage
FROM base AS full-build
# npm's download cache (~300 MB) is never read again inside the image
RUN npm install && npm cache clean --force
COPY . .
# .next/cache only speeds up the next `next build`, which never sees this layer.
# Shipping it adds ~490 MB to both images and to every pod's image pull on deploy.
RUN npm run build && npm run openapi:build && rm -rf .next/cache
EXPOSE 3000
CMD ["npm", "start"]

# Production stage
FROM base AS release
RUN apk add --no-cache jemalloc
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=full-build /app/.next ./.next
COPY --from=full-build /app/public ./public
COPY --from=full-build /app/templates ./templates
# next start reloads this file at runtime. Without it, images.remotePatterns
# is empty and org logos (S3 via /_next/image) return 400.
COPY --from=full-build /app/next.config.mjs ./next.config.mjs
# Read at runtime by src/modules/shared/llm/config.ts. Without it every LLM call fails.
COPY --from=full-build /app/llm_config.yaml ./llm_config.yaml
# Read at runtime by src/backend/pdf-extraction/registry.ts (adapter prompts).
COPY --from=full-build /app/src/backend/pdf-extraction/adapters ./src/backend/pdf-extraction/adapters
COPY --from=full-build /app/src/backend/pdf-extraction/prompts ./src/backend/pdf-extraction/prompts
COPY --from=full-build /app/src/backend/pdf-extraction/methods/replay/responses ./src/backend/pdf-extraction/methods/replay/responses
# narenas: jemalloc sizes its arena count from the host's CPUs, not the pod's CPU limit.
# background_thread and the decay times hand freed pages back while the server is idle.
ENV LD_PRELOAD=/usr/lib/libjemalloc.so.2 \
    MALLOC_CONF=narenas:2,background_thread:true,dirty_decay_ms:5000,muzzy_decay_ms:5000
EXPOSE 3000
# node directly, not `npm run start`: npm stays alive as a parent process (about 12 MiB
# of the pod's memory) and adds its start-up time to every pod start.
# keepAliveTimeout above the ingress controller's 60 s upstream keep-alive, so nginx
# never reuses a connection that Node has just closed (Node's default is 5 s).
CMD ["node", "node_modules/next/dist/bin/next", "start", "--keepAliveTimeout", "65000"]
