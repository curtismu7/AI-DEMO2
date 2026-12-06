ARG GIT_SHA=unknown
FROM node:26-alpine
LABEL org.opencontainers.image.source=https://github.com/cmuir_pingcorp/AI-DEMO2
ARG GIT_SHA
ENV GIT_SHA=$GIT_SHA NODE_ENV=production

WORKDIR /app
# No dependencies: node:http and fetch only. Runs read-only as the image's node user.
COPY package.json translate.js server.js ./
USER node

EXPOSE 8087

# The sidecar binds 127.0.0.1, so the probe runs inside the container.
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT:-8087}/health || exit 1

CMD ["node", "server.js"]
