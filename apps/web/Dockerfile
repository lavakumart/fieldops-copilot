FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# Next.js fixes this address during the build. Compose and Kubernetes both name the API service "api".
ARG API_URL=http://api:3000
RUN API_URL=$API_URL npm run build

FROM node:24-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3001
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
# The number of the "node" user: Kubernetes can only check a number.
USER 1000
EXPOSE 3001
CMD ["node", "server.js"]
