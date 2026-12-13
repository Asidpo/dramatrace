#!/bin/sh
# DramaTrace 备份：打包 PocketBase 数据目录（SQLite + 上传文件）。
# 用法：sh infra/scripts/backup.sh [pb_data目录] [输出目录]
# 建议配合 cron 每天执行，并把备份同步到另一台机器/网盘。
set -e
DATA_DIR="${1:-infra/pocketbase/pb_data}"
OUT_DIR="${2:-backups}"
mkdir -p "$OUT_DIR"
STAMP=$(date +%Y%m%d-%H%M%S)
OUT="$OUT_DIR/dramatrace-backup-$STAMP.tar.gz"
if [ -f "$DATA_DIR/data.db" ] && command -v sqlite3 >/dev/null 2>&1; then
  # 在线一致性快照，避免直接拷正在写入的 SQLite 文件
  TMP=$(mktemp -d)
  sqlite3 "$DATA_DIR/data.db" ".backup '$TMP/data.db'"
  cp -r "$DATA_DIR"/. "$TMP"/ 2>/dev/null || true
  sqlite3 "$DATA_DIR/data.db" ".backup '$TMP/data.db'"
  tar -czf "$OUT" -C "$TMP" .
  rm -rf "$TMP"
else
  tar -czf "$OUT" -C "$DATA_DIR" .
fi
echo "备份完成：$OUT"
echo "恢复：停服务后把压缩包解压回 pb_data 目录，再启动服务。详见 docs/BACKUP.md"
