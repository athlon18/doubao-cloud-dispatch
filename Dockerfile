# syntax=docker/dockerfile:1

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=18787 \
    HOME=/home/dcd \
    DCD_CONFIG_DIR=/data \
    DCD_CACHE_DIR=/cache \
    TZ=Asia/Shanghai
# Android 动态签名侧车 scripts/android-dynamic-signer-cli.py 仅用 Python 标准库；镜像内装最小 python3。
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 \
 && rm -rf /var/lib/apt/lists/*
RUN groupadd --system --gid 10001 dcd \
 && useradd --system --uid 10001 --gid dcd --home-dir /home/dcd --create-home --shell /usr/sbin/nologin dcd \
 && mkdir -p /app /data /cache /opt/dcd-cache \
 && chown -R dcd:dcd /data /cache /opt/dcd-cache /home/dcd
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY bin ./bin
COPY src ./src
COPY config ./config
COPY scripts ./scripts
COPY README.md LICENSE ./
COPY deploy/docker/entrypoint.sh /usr/local/bin/dcd-entrypoint.sh
RUN chmod 0755 /usr/local/bin/dcd-entrypoint.sh \
 && chmod -R a+rX,go-w /app \
 && DCD_CACHE_DIR=/opt/dcd-cache node scripts/fetch-sdk.mjs >/dev/null \
 && chown -R dcd:dcd /opt/dcd-cache
EXPOSE 18787
VOLUME ["/data", "/cache"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:18787/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/local/bin/dcd-entrypoint.sh"]
CMD ["node", "bin/doubao-cloud-gateway.mjs"]
