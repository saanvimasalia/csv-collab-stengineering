# Build context is the repository root (so the test stage can include sample-data/).

# ---- dependencies -------------------------------------------------------------------
FROM node:22-alpine AS deps
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci

# ---- compile TypeScript -------------------------------------------------------------
FROM deps AS build
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build

# ---- test image: `docker compose --profile test run --rm backend-test` -------------
FROM deps AS test
COPY backend/ ./
COPY sample-data /app/sample-data
CMD ["npm", "test"]

# ---- production image ---------------------------------------------------------------
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/backend/dist ./dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=5s --timeout=3s --retries=20 \
  CMD wget -qO- http://127.0.0.1:3000/api/health || exit 1
CMD ["node", "dist/index.js"]
