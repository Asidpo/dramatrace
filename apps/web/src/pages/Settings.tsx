import { useEffect, useRef, useState } from 'react'
import { logout } from '../lib/pb'
import {
  clearQueue,
  conflictCount,
  flushQueue,
  pendingOpsCount,
} from '../lib/offline'
import { getSettings, saveSettings, TMDB_BASE_OPTIONS, type Settings } from '../lib/settings'
import {
  createPending,
  isSuperuser,
  listProgress,
  listShows,
  saveShow,
  updateShow,
} from '../lib/api'
import { sendNotify } from '../lib/notify'
import {
  buildIcs,
  downloadFile,
  exportCsv,
  exportJson,
  parseImport,
  pendingDedupKey,
} from '../lib/transfer'

export default function Settings() {
  const [s, setS] = useState<Settings>(getSettings())
  const [queueN, setQueueN] = useState(0)
  const [confN, setConfN] = useState(0)
  const [msg, setMsg] = useState('')
  const [dataMsg, setDataMsg] = useState('')
  const [dataBusy, setDataBusy] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  async function refreshCounts() {
    setQueueN(await pendingOpsCount())
    setConfN(await conflictCount())
  }

  useEffect(() => {
    void refreshCounts()
  }, [])

  function save() {
    saveSettings(s)
    setMsg('已保存。服务器地址修改后重新登录生效。')
  }

  async function syncNow() {
    setMsg('')
    const ok = await flushQueue()
    await refreshCounts()
    setMsg(ok ? '同步完成' : '部分记录仍待同步（网络不可用？）')
  }

  async function doClearQueue() {
    if (!window.confirm('确定清空离线队列？未同步的记录将丢失。')) return
    await clearQueue()
    await refreshCounts()
    setMsg('离线队列已清空')
  }

  async function doExport(kind: 'json' | 'csv' | 'ics') {
    setDataBusy(true)
    setDataMsg('')
    try {
      const [shows, progress] = await Promise.all([listShows(), listProgress()])
      const stamp = new Date().toISOString().slice(0, 10)
      if (kind === 'json') downloadFile(`dramatrace-${stamp}.json`, exportJson(shows, progress))
      else if (kind === 'csv') downloadFile(`dramatrace-${stamp}.csv`, exportCsv(shows, progress), 'text/csv')
      else downloadFile(`dramatrace-next-episodes-${stamp}.ics`, buildIcs(shows), 'text/calendar')
      setDataMsg(
        kind === 'ics'
          ? '日历文件已导出，可导入手机日历；下一集日期来自 TMDB 元数据刷新。'
          : `已导出 ${shows.length} 部剧、${progress.length} 条进度。`,
      )
    } catch (e) {
      setDataMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setDataBusy(false)
    }
  }

  async function doImport(file: File) {
    setDataBusy(true)
    setDataMsg('')
    try {
      const items = parseImport(await file.text(), file.name)
      if (!items.length) throw new Error('文件里没有可导入的记录')
      const shows = await listShows()
      const byTmdb = new Map(shows.filter((x) => x.tmdb_id).map((x) => [x.tmdb_id, x]))
      const byName = new Map(shows.map((x) => [x.name.trim().toLowerCase(), x]))
      let createdShows = 0
      let pendingCreated = 0
      let skipped = 0
      for (const item of items) {
        let show = (item.tmdb_id ? byTmdb.get(item.tmdb_id) : undefined) ??
          byName.get(item.title.trim().toLowerCase())
        if (!show) {
          show = await saveShow({
            name: item.title,
            tmdb_id: item.tmdb_id,
            status: item.status ?? (item.episode ? 'watching' : 'want'),
            rating: item.rating,
            source: item.tmdb_id ? 'tmdb' : 'manual',
          })
          createdShows++
          byName.set(show.name.trim().toLowerCase(), show)
          if (show.tmdb_id) byTmdb.set(show.tmdb_id, show)
        } else if (item.status || item.rating) {
          await updateShow(show.id, {
            status: item.status ?? show.status,
            rating: item.rating ?? show.rating,
          })
        }
        if (item.episode) {
          try {
            await createPending({
              show: show.id,
              source_plugin: item.source,
              raw_payload: item,
              parsed: { text: `${item.title} S${item.season ?? 1}E${item.episode}` },
              match_season: item.season ?? 1,
              match_episode: item.episode,
              match_position_seconds: item.position_seconds,
              confidence: 0.9,
              dedup_key: pendingDedupKey(item, show.id),
              status: 'pending',
            })
            pendingCreated++
          } catch {
            skipped++ // dedup_key 唯一约束：重复导入自动跳过
          }
        }
      }
      setDataMsg(
        `导入完成：新建 ${createdShows} 部剧，${pendingCreated} 条进度进入待审核` +
          (skipped ? `，${skipped} 条重复已跳过` : '') +
          '。到「待审核」页确认后写入进度。',
      )
      if (s.notifyOnPending && pendingCreated > 0) {
        await sendNotify(s, '剧迹：有新的待审核记录', `${pendingCreated} 条导入记录等待确认`)
      }
    } catch (e) {
      setDataMsg(e instanceof Error ? e.message : String(e))
    } finally {
      setDataBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  async function testNotify() {
    saveSettings(s)
    const ok = await sendNotify(s, '剧迹测试通知', '通知 webhook 配置成功')
    setDataMsg(ok ? '测试通知已发送' : '发送失败：检查 webhook 地址是否可达（浏览器跨域也可能拦截）')
  }

  function doLogout() {
    logout()
    window.location.reload()
  }

  return (
    <>
      <h1 className="page-title">设置</h1>

      <div className="card">
        <label>服务器地址（PocketBase，留空 = 当前页面同源）</label>
        <input
          placeholder="http://192.168.1.10:8090"
          value={s.serverUrl}
          onChange={(e) => setS({ ...s, serverUrl: e.target.value.trim() })}
        />
        <p className="muted">
          Android 端需填服务器完整地址（局域网 IP 或域名）；网页端留空即可。
        </p>

        <label>TMDB API Key（v3）</label>
        <input
          placeholder="留空则只能手动添加剧集"
          value={s.tmdbKey}
          onChange={(e) => setS({ ...s, tmdbKey: e.target.value.trim() })}
        />
        <p className="muted">
          免费注册获取：themoviedb.org → 账户设置 → API → 申请 API Key（v3）。
        </p>

        <label>TMDB API 基础地址</label>
        <input
          list="tmdb-bases"
          value={s.tmdbBaseUrl}
          onChange={(e) => setS({ ...s, tmdbBaseUrl: e.target.value.trim() })}
        />
        <datalist id="tmdb-bases">
          {TMDB_BASE_OPTIONS.map((u) => (
            <option key={u} value={u} />
          ))}
        </datalist>
        <p className="muted">官方接口不通时可换成社区镜像（可用性自行核实）。</p>

        <label>截图 OCR 服务地址（可选）</label>
        <input
          placeholder="http://192.168.1.10:8091"
          value={s.ocrUrl}
          onChange={(e) => setS({ ...s, ocrUrl: e.target.value.trim() })}
        />
        <p className="muted">自托管 PaddleOCR 服务地址，配置后即可使用截图自动记录。</p>

        <div style={{ marginTop: 16 }}>
          <button onClick={save}>保存设置</button>
        </div>
        {msg && <p className="ok-text">{msg}</p>}
      </div>

      <div className="card">
        <div className="row between">
          <div>
            <strong>离线队列</strong>
            <div className="muted">
              {queueN} 条待同步{confN > 0 ? `，其中 ${confN} 条与服务端冲突` : ''}
            </div>
          </div>
          <div className="row">
            <button className="secondary" onClick={() => void syncNow()} disabled={!queueN}>
              立即同步
            </button>
            <button className="ghost danger" onClick={() => void doClearQueue()} disabled={!queueN}>
              清空
            </button>
          </div>
        </div>
        {confN > 0 && (
          <p className="muted" style={{ marginTop: 8 }}>
            冲突说明：同一集在本地与服务端都有记录。保留本地版本的冲突记录会被跳过，
            可到对应剧集页手动核对后编辑保存。
          </p>
        )}
      </div>

      <div className="card">
        <strong>数据：导出 / 导入 / 日历</strong>
        <p className="muted">
          导出 JSON/CSV 做备份或迁移；导入支持 DramaTrace JSON、Trakt 导出 JSON、
          通用 CSV，进度记录会先进入「待审核」，确认后才写入。
        </p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="secondary" disabled={dataBusy} onClick={() => void doExport('json')}>
            导出 JSON
          </button>
          <button className="secondary" disabled={dataBusy} onClick={() => void doExport('csv')}>
            导出 CSV
          </button>
          <button className="secondary" disabled={dataBusy} onClick={() => void doExport('ics')}>
            导出更新日历 .ics
          </button>
          <button disabled={dataBusy} onClick={() => fileRef.current?.click()}>
            {dataBusy ? '处理中…' : '导入文件'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,.csv,application/json,text/csv"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void doImport(f)
            }}
          />
        </div>
        {dataMsg && <p className="muted" style={{ marginTop: 8 }}>{dataMsg}</p>}
      </div>

      <div className="card">
        <strong>通知与自动记录</strong>
        <label>通知 webhook 地址（可选，ntfy/自建转发均可）</label>
        <input
          placeholder="https://ntfy.sh/你的主题 或自建转发地址"
          value={s.notifyWebhookUrl}
          onChange={(e) => setS({ ...s, notifyWebhookUrl: e.target.value.trim() })}
        />
        <div className="row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <label style={{ margin: 0, display: 'flex', gap: 6, alignItems: 'center', color: 'var(--text)' }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={s.notifyOnPending}
              onChange={(e) => setS({ ...s, notifyOnPending: e.target.checked })}
            />
            有待审核记录时通知
          </label>
          <label style={{ margin: 0, display: 'flex', gap: 6, alignItems: 'center', color: 'var(--text)' }}>
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={s.notifyOnNewEpisode}
              onChange={(e) => setS({ ...s, notifyOnNewEpisode: e.target.checked })}
            />
            新集更新时通知
          </label>
          <button className="secondary small" onClick={() => void testNotify()}>
            发送测试通知
          </button>
        </div>
        <p className="muted" style={{ marginTop: 10 }}>
          Jellyfin/Plex/Emby 自动记录：在媒体服务器 webhook 插件里填
          {' '}<code>{`${(s.serverUrl || window.location.origin).replace(/\/$/, '')}/api/dramatrace/webhooks/jellyfin`}</code>，
          请求头 <code>X-Dramatrace-Token</code> 填服务端环境变量
          {' '}<code>DRAMATRACE_WEBHOOK_TOKEN</code> 的值。播放事件会生成待审核记录。
          详见仓库 docs/API.md。
        </p>
      </div>

      <div className="card">
        <div className="row between">
          <div>
            <strong>账号</strong>
            <div className="muted">{isSuperuser() ? '当前为超级管理员（旧单用户模式）' : '当前为普通用户账号'}</div>
          </div>
          <button className="danger" onClick={doLogout}>
            退出登录
          </button>
        </div>
      </div>

      <p className="muted">剧迹 DramaTrace v0.1 · MIT License · 数据全部存储在你的自托管服务上</p>
    </>
  )
}
