# One container = the whole shop server: Next app + sync API + SQLite. State lives ONLY in /data (mount a persistent volume there).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production PORT=8080 HOST=0.0.0.0 TARAZU_DATA_DIR=/data TARAZU_HTTP=1 TARA_PROVIDER=rules
COPY --from=build /app /app
RUN useradd -r -u 10001 tarazu && mkdir -p /data && chown -R tarazu /data
USER tarazu
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "backend/server.mjs"]
