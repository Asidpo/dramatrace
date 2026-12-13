#!/bin/sh
set -e
# 可选：设置 PB_ADMIN_EMAIL + PB_ADMIN_PASSWORD 时启动前 upsert 超级管理员。
# 密码只从环境变量读取，绝不写入镜像或仓库。未设置则直接启动，
# 首次访问 /_/ 按 PocketBase 引导创建管理员。
if [ -n "$PB_ADMIN_EMAIL" ] && [ -n "$PB_ADMIN_PASSWORD" ]; then
  /pb/pocketbase superuser upsert "$PB_ADMIN_EMAIL" "$PB_ADMIN_PASSWORD" --dir=/pb/pb_data
fi
exec /pb/pocketbase serve --http=0.0.0.0:${PORT:-8090} --dir=/pb/pb_data --publicDir=/pb/pb_public
