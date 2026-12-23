FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json tsup.config.ts ./
COPY src ./src
# sharp is optional for the library. Here it adds WebP and the pass for dark photos.
# Making it a normal dependency keeps the version from the lockfile.
RUN npm run build \
  && npm pkg set "dependencies.sharp=$(npm pkg get devDependencies.sharp | tr -d '"')" \
  && npm pkg delete devDependencies.sharp \
  && npm prune --omit=dev --ignore-scripts

FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/health || exit 1
CMD ["node", "dist/cli.js", "serve", "--host", "0.0.0.0", "--port", "8080", "--db", "/data/slips.db"]
