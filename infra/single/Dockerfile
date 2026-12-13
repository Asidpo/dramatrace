# DramaTrace 单容器镜像：PocketBase 同时托管 API 与前端静态文件（pb_public）。
# 构建上下文为仓库根目录：docker build -f infra/single/Dockerfile -t dramatrace .
FROM node:22-alpine AS web-build
WORKDIR /app
RUN npm install -g pnpm@11
COPY apps/web/package.json apps/web/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY apps/web/ ./
RUN pnpm run build

FROM alpine:3.20
ARG PB_VERSION=0.40.6
RUN apk add --no-cache unzip ca-certificates wget sqlite
RUN wget https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip -O /tmp/pb.zip \
  && unzip /tmp/pb.zip -d /pb \
  && rm /tmp/pb.zip
COPY infra/pocketbase/pb_migrations /pb/pb_migrations
COPY infra/pocketbase/pb_hooks /pb/pb_hooks
COPY --from=web-build /app/dist /pb/pb_public
COPY infra/single/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
WORKDIR /pb
VOLUME ["/pb/pb_data"]
EXPOSE 8090
ENTRYPOINT ["/entrypoint.sh"]
