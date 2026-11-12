# ============================================================================
# Etapa 1: Build (Frontend Vite + Backend TypeScript + Compilación SQLite)
# ============================================================================
FROM node:22-bookworm-slim AS builder

# Herramientas de compilación necesarias para better-sqlite3 en caso de no usar prebuild
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    make \
    g++ \
    && rm -rf /var/lib/apt/lists/*

# Activar pnpm mediante Corepack
RUN corepack enable && corepack prepare pnpm@latest --activate

WORKDIR /app

# Copiar manifiestos de dependencias
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# Instalar todas las dependencias (incluyendo devDependencies para compilar)
RUN pnpm install --frozen-lockfile

# Copiar código fuente y esquema SQL
COPY tsconfig.json tsconfig.server.json vite.config.ts schema.sql ./
COPY shared ./shared
COPY src ./src

# Compilar frontend (dist/client) y backend (dist/src/server)
RUN pnpm run build

# Dejar únicamente dependencias de producción
RUN pnpm prune --prod

# ============================================================================
# Etapa 2: Producción (Runtime ligero)
# ============================================================================
FROM node:22-bookworm-slim AS runner

ENV NODE_ENV=production
ENV PORT=3000

WORKDIR /app

# Crear directorio persistente para SQLite con permisos del usuario node
RUN mkdir -p /app/data && chown -R node:node /app

# Copiar artefactos compilados, node_modules de producción y schema.sql
COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/schema.sql ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist

USER node

VOLUME ["/app/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/src/server/index.js"]
