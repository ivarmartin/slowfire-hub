# The official Node.js image (made for both ARM, like the Home Assistant Green, and ordinary PCs).
# Named here rather than taken from Home Assistant's build settings, which proved unreliable.
FROM node:22-alpine
COPY server /hub/server
COPY web /hub/web
# (for its version number, which the hub reports to TVs)
COPY config.yaml /hub/config.yaml
# Home Assistant keeps /data between restarts and updates, and includes it in backups.
ENV HUB_DATA=/data
CMD ["node", "/hub/server/server.mjs"]
