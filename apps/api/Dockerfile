# The API, and the job that prepares the database (node scripts/setup.ts).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-alpine
ENV NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
# setup.ts runs without a build step and shares src/config.ts with the API.
COPY --from=build /app/src/config.ts ./src/config.ts
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/migrations ./migrations
# The number of the "node" user: Kubernetes can only check a number.
USER 1000
EXPOSE 3000
CMD ["node", "dist/main.js"]
