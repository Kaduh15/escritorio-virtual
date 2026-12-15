# syntax=docker/dockerfile:1
#
# Imagem do Escritório Virtual: constrói a interface + o servidor empacotado e
# roda só com o Node (sem node_modules na imagem final). Funciona em amd64 e arm64.

# ---------- build ----------
FROM node:26-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .
RUN npm run build:deploy

# ---------- runtime ----------
FROM node:26-alpine AS runtime

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173

WORKDIR /app

COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server/server.mjs ./server.mjs

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=4s --start-period=8s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:4173/api/health || exit 1

CMD ["node", "server.mjs", "--serve"]
