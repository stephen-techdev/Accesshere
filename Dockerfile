# Accesshere — alternative deployment on any long-running host (Docker / VPS)
FROM node:22-bookworm-slim

# python3 + pip for yt-dlp, ffmpeg for optional video+audio muxing.
# "yt-dlp[default]" also installs yt-dlp-ejs, the JS challenge solver
# YouTube needs from datacenter IPs. Node from the base image runs it.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default]"

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY server.js ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Run as the unprivileged user shipped with the image
USER node

CMD ["node", "server.js"]
