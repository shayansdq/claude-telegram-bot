# Claude Telegram Bot — container image
# Runs the bot with tsx (same as local dev). Includes ffmpeg + ImageMagick so
# Claude can process video and images inside the container.
FROM node:22-bookworm-slim

# System tools: ffmpeg/ImageMagick for media work, git + ca-certificates for the
# Claude Agent SDK runtime.
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg \
      imagemagick \
      git \
      ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies first for better layer caching.
COPY package.json package-lock.json ./
RUN npm install && npm cache clean --force

# Application source.
COPY tsconfig.json ./
COPY src ./src

ENV NODE_ENV=production
RUN mkdir -p /app/media

# Secrets are provided at runtime via env (see docker-compose.yml / --env-file),
# never baked into the image.
CMD ["npx", "tsx", "src/index.ts"]
