# Stage 1: compile the TypeScript and compress the code and JSON files (DESIGN.md 12.6).
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY scripts ./scripts
COPY shared ./shared
COPY server ./server
COPY client ./client
# Tests are not part of the image: compile without them.
RUN mkdir -p tests && npm run build
COPY assets ./assets
RUN node scripts/compress.mjs dist assets

# Stage 2: only the compiled files and the assets. No runtime dependencies.
FROM node:22-alpine
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY package.json LICENSE ./
COPY --from=build /src/dist/server ./dist/server
COPY --from=build /src/dist/shared ./dist/shared
COPY --from=build /src/dist/client ./dist/client
COPY --from=build /src/assets ./assets
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
CMD ["node", "dist/server/main.js"]
