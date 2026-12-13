# DramaTrace API 与插件入口

DramaTrace 的自动记录统一走「待审核」机制：外部系统只负责把建议记录
送进来，用户在「待审核」页确认/合并/忽略后才写入正式进度。
这样 OCR、媒体服务器 webhook、导入器都不会覆盖手动编辑的数据。

## 1. Webhook 入口（推荐给插件用）

服务端必须先设置环境变量（不设置则接口返回 503）：

```bash
DRAMATRACE_WEBHOOK_TOKEN=<你自己生成的随机字符串>
# 可选：新待审核记录通知
DRAMATRACE_NOTIFY_WEBHOOK_URL=<通知 webhook 地址>
# 可选：普通用户模式下，webhook 记录归属的用户 id
DRAMATRACE_WEBHOOK_OWNER_ID=<users 集合里的记录 id>
```

请求头带上 token（三选一）：`X-Dramatrace-Token: <token>`、
`Authorization: Bearer <token>`、或 URL 参数 `?token=<token>`。

| 端点 | 用途 |
|---|---|
| `POST /api/dramatrace/webhooks/jellyfin` | Jellyfin Webhook 插件播放事件 |
| `POST /api/dramatrace/webhooks/emby` | Emby webhook 播放事件 |
| `POST /api/dramatrace/webhooks/plex` | Plex webhook（media.play/pause/scrobble） |
| `POST /api/dramatrace/pending` | 通用入口，自定义导入器/脚本 |

### Jellyfin 配置

1. Jellyfin 安装 Webhook 插件，新增 Generic Destination。
2. URL 填 `http://<服务器>:8090/api/dramatrace/webhooks/jellyfin`。
3. 请求头加 `X-Dramatrace-Token`，值与服务端环境变量一致。
4. 勾选 Playback Start / Progress / Stop 事件，模板用默认 JSON 即可。

服务端会解析 `SeriesName`、`ParentIndexNumber`（季）、`IndexNumber`（集）、
`PlaybackPositionTicks`（位置，自动换算秒）、`Item.ProviderIds.Tmdb`，
优先按 TMDB 编号匹配剧集，其次按剧名/原名精确匹配。
匹配不到也会生成待审核记录（置信度较低），用户可忽略或先建剧再确认。

### 通用入口示例

```bash
curl -X POST http://<服务器>:8090/api/dramatrace/pending \
  -H 'Content-Type: application/json' \
  -H 'X-Dramatrace-Token: <token>' \
  -d '{
    "title": "三体",
    "tmdb_id": 108545,
    "season": 1,
    "episode": 3,
    "position_seconds": 600
  }'
```

响应 `201 {ok, id, matched, show, season, episode, position_seconds}`；
同一天同一集同一分钟桶重复上报返回 `200 {ok, duplicate: true}`，不会重复建记录。

## 2. 直接写 pending_records（已登录用户/管理员）

也可以用 PocketBase REST API 直接创建待审核记录，字段如下：

| 字段 | 说明 |
|---|---|
| `show` | shows 记录 id（可空，未匹配时） |
| `source_plugin` | 来源标识，如 `ocr`、`jellyfin`、`my-importer` |
| `raw_payload` | 原始数据 JSON，便于排查 |
| `parsed` | 解析结果 JSON，建议含 `text`/`title` 供审核页展示 |
| `match_season` / `match_episode` | 季/集号 |
| `match_position_seconds` | 播放位置（秒） |
| `confidence` | 0~1 置信度 |
| `dedup_key` | 去重键，唯一约束，重复写入会被拒绝 |
| `status` | 固定 `pending`，确认后由前端改为 confirmed/merged/ignored |

## 3. 数据集合速览

- `shows`：剧集，含 `status`（want/watching/completed/dropped）、`rating`（0~5）、
  `notes`、`started_at`/`finished_at`、`next_episode_*`、`tmdb_cache`、`owner`。
- `progress`：观看进度，唯一约束（剧+季+集），含分钟级位置、设备、手动标记。
- `pending_records`：待审核建议，见上。
- `history_log`：进度变更审计流水，服务端钩子自动写入。
- `users`：普通用户（可选）。旧单用户模式继续用超级管理员登录；
  普通用户数据按 `owner` 隔离，未归属的旧数据对已登录用户可见。

## 4. 导入导出格式

设置页可导出 JSON（DramaTrace 自有格式，含 shows+progress）与 CSV，
并导入 DramaTrace JSON、Trakt 导出 JSON、通用 CSV
（列名 `title,tmdb_id,status,rating,season,episode,position_seconds,watched_at`）。
导入的进度同样先进待审核。
