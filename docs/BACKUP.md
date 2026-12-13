# 备份与恢复

DramaTrace 的数据都在 PocketBase 的 `pb_data` 目录里（SQLite + 上传文件），
备份就是定期把这个目录打包一份，并同步到另一台机器或网盘。

## 备份

```bash
# 双服务 compose（infra/docker-compose.yml，数据在 infra/pocketbase/pb_data）
sh infra/scripts/backup.sh infra/pocketbase/pb_data backups

# 单容器 compose（数据在 Docker 卷 dramatrace_data）
docker run --rm -v dramatrace_data:/data -v "$PWD/backups":/backups alpine \
  tar -czf /backups/dramatrace-backup-$(date +%Y%m%d-%H%M%S).tar.gz -C /data .
```

脚本在有 `sqlite3` 时会先做在线一致性快照再打包，服务不用停。
建议用 cron 每天跑一次，并保留最近 7~14 份。

另外，设置页的「导出 JSON」是应用层备份（剧集+进度），
适合换机迁移；整目录备份则连账号、待审核、审计流水一起保留。

## 恢复

1. 停掉服务（`docker compose down` 或停 PocketBase 进程）。
2. 把备份包解压回 `pb_data` 目录（单容器则解压进数据卷）。
3. 重新启动服务，打开网页确认数据在。

注意：Render 免费档没有持久盘，重启后数据会丢，只适合演示；
正式使用请用自托管 compose/单容器并做好上面的备份。
