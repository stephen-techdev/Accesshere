# Accesshere — real deployment (Render, Railway, Fly.io, any VPS)
# Vercel cannot run this image's job: serverless caps responses at 4.5 MB and
# has no persistent Python/yt-dlp runtime.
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

COPY server.js vercel.json ./
COPY src ./src
COPY public ./public

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

# Run as the unprivileged user shipped with the image
USER node

CMD ["node", "server.js"]
