FROM node:22-alpine

RUN apk add --no-cache tzdata
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY public ./public

ARG VERSION=dev
ENV NODE_ENV=production \
    TZ=Europe/Brussels \
    PORT=8484 \
    DATA_DIR=/data \
    MARQUEE_VERSION=$VERSION

VOLUME /data
EXPOSE 8484
HEALTHCHECK --interval=60s --timeout=5s CMD wget -qO- http://127.0.0.1:8484/healthz || exit 1
CMD ["node", "server.js"]
