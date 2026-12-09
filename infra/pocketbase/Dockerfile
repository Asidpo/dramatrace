# 演示用：官方二进制，版本与 CI 一致 v0.40.6
FROM alpine:3.20
ARG PB_VERSION=0.40.6
RUN apk add --no-cache unzip ca-certificates wget
RUN wget https://github.com/pocketbase/pocketbase/releases/download/v${PB_VERSION}/pocketbase_${PB_VERSION}_linux_amd64.zip -O /tmp/pb.zip \
  && unzip /tmp/pb.zip -d /pb \
  && rm /tmp/pb.zip
COPY pb_migrations /pb/pb_migrations
COPY pb_hooks /pb/pb_hooks
WORKDIR /pb
EXPOSE 10000
CMD ["sh", "-c", "./pocketbase serve --http=0.0.0.0:${PORT:-10000} --dir=/pb/pb_data"]
