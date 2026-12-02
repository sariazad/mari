# مرئي — صورة الإنتاج: Node 22 + ffmpeg + Shaka Packager في عملية واحدة. القاعدة في /data (قرص محلي)،
# والوسائط في /media (مجلد NFS مركّب من خادم التخزين)، والعمل المؤقت للتحويل في /scratch (قرص محلي سريع).
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ARG SHAKA_VERSION=v3.9.3
ENV NODE_ENV=production NODE_NO_WARNINGS=1 HOST=0.0.0.0 PORT=3000 DATA_DIR=/data MEDIA_DIR=/media SCRATCH_DIR=/scratch TRUST_PROXY=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl tini \
 && curl -fsSL -o /usr/local/bin/packager "https://github.com/shaka-project/shaka-packager/releases/download/${SHAKA_VERSION}/packager-linux-x64" \
 && chmod +x /usr/local/bin/packager && packager --version \
 && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# المستخدم بنفس UID/GID المالك لمجلد NFS (اضبطه عند البناء إن اختلف)
ARG APP_UID=1000
ARG APP_GID=1000
RUN mkdir -p /data /media /scratch && chown -R ${APP_UID}:${APP_GID} /data /media /scratch
COPY --from=build --chown=${APP_UID}:${APP_GID} /src/node_modules ./node_modules
COPY --from=build --chown=${APP_UID}:${APP_GID} /src/dist ./dist
COPY --chown=${APP_UID}:${APP_GID} package.json ./
COPY --chown=${APP_UID}:${APP_GID} server ./server
COPY --chown=${APP_UID}:${APP_GID} shared ./shared
USER ${APP_UID}:${APP_GID}
VOLUME ["/data", "/scratch"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "--max-old-space-size=1024", "server/index.js"]
