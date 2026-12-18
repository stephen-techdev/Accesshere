# Accesshere — real deployment (Render, Railway, Fly.io, any VPS)
# Vercel cannot run this image's job: serverless caps responses at 4.5 MB and
# has no persistent Python/yt-dlp runtime.
FROM node:22-bookworm-slim

# python3 + pip for yt-dlp, ffmpeg for optional video+audio muxing
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir --break-system-packages yt-dlp

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js vercel.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Run as the unprivileged user shipped with the image
USER node

CMD ["node", "server.js"]
