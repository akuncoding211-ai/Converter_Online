# Multi-stage Dockerfile optimized for Render Free Tier (512 MB RAM) with ffmpeg + ffprobe + yt-dlp
FROM node:22-bookworm-slim AS builder

WORKDIR /app
COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runner

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
  && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && /usr/local/bin/yt-dlp --version \
  && apt-get purge -y --auto-remove curl \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=3000 \
    FREE_TIER_SAFE=true \
    YTDLP_BIN=/usr/local/bin/yt-dlp \
    XDG_CACHE_HOME=/tmp/.cache \
    MAX_UPLOAD_MB=50 \
    DIRECT_MAX_MB=150 \
    FFMPEG_THREADS=1 \
    MAX_CONCURRENT_JOBS=1 \
    RATE_LIMIT_PER_MIN=20 \
    TIKTOK_MAX_DOWNLOAD_MB=80 \
    TIKTOK_MAX_AUDIO_REENCODE_MB=20 \
    NODE_OPTIONS="--max-old-space-size=320"

WORKDIR /app
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/dist-server ./dist-server

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/server.mjs"]
