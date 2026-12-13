import { useEffect, useMemo, useState } from 'react'
import { listHistory, listProgress, listShows } from '../lib/api'
import { computeStats } from '../lib/stats'
import { SHOW_STATUS_LABELS, type Progress, type Show } from '../lib/types'

const DEVICE_LABELS: Record<string, string> = {
  mobile: '手机',
  tv: '电视',
  web: '网页',
  other: '其他',
}

export default function Stats() {
  const [shows, setShows] = useState<Show[]>([])
  const [progress, setProgress] = useState<Progress[]>([])
  const [historyCount, setHistoryCount] = useState(0)
  const [err, setErr] = useState('')

  useEffect(() => {
    void (async () => {
      try {
        const [s, p, h] = await Promise.all([listShows(), listProgress(), listHistory()])
        setShows(s)
        setProgress(p)
        setHistoryCount(h.length)
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      }
    })()
  }, [])

  const stats = useMemo(() => computeStats(shows, progress), [shows, progress])
  const maxMonth = Math.max(1, ...stats.byMonth.map((m) => m.episodes))

  return (
    <>
      <h1 className="page-title">统计</h1>
      {err && <p className="error">{err}</p>}
      <div className="stat-grid">
        <div className="card">
          <div className="stat-num">{stats.showCount}</div>
          <div className="muted">追剧总数</div>
        </div>
        <div className="card">
          <div className="stat-num">{stats.episodeCount}</div>
          <div className="muted">记录集数（看完 {stats.completedEpisodes} 集）</div>
        </div>
        <div className="card">
          <div className="stat-num">{Math.floor(stats.totalMinutes / 60)}h{stats.totalMinutes % 60}m</div>
          <div className="muted">累计观看时长（按记录位置/时长估算）</div>
        </div>
        <div className="card">
          <div className="stat-num">{stats.avgRating ?? '—'}</div>
          <div className="muted">平均评分（5 星制）</div>
        </div>
      </div>

      <div className="card">
        <strong>按状态</strong>
        {Object.entries(SHOW_STATUS_LABELS).map(([k, label]) => (
          <div key={k} className="bar-row">
            <span style={{ width: 48 }}>{label}</span>
            <div className="bar-track">
              <span style={{ width: `${stats.showCount ? ((stats.byStatus[k] ?? 0) / stats.showCount) * 100 : 0}%` }} />
            </div>
            <span className="muted">{stats.byStatus[k] ?? 0} 部</span>
          </div>
        ))}
      </div>

      <div className="card">
        <strong>按设备</strong>
        {Object.entries(stats.byDevice).length === 0 && <p className="muted">暂无记录</p>}
        {Object.entries(stats.byDevice).map(([k, v]) => (
          <div key={k} className="bar-row">
            <span style={{ width: 48 }}>{DEVICE_LABELS[k] ?? k}</span>
            <div className="bar-track">
              <span style={{ width: `${stats.episodeCount ? (v / stats.episodeCount) * 100 : 0}%` }} />
            </div>
            <span className="muted">{v} 集</span>
          </div>
        ))}
      </div>

      <div className="card">
        <strong>近 12 个月趋势</strong>
        {stats.byMonth.length === 0 && <p className="muted">暂无记录</p>}
        {stats.byMonth.map((m) => (
          <div key={m.month} className="bar-row">
            <span style={{ width: 72 }}>{m.month}</span>
            <div className="bar-track">
              <span style={{ width: `${(m.episodes / maxMonth) * 100}%` }} />
            </div>
            <span className="muted">{m.episodes} 集 · {m.minutes} 分钟</span>
          </div>
        ))}
      </div>

      <div className="card">
        <strong>看得最多的剧</strong>
        {stats.topShows.filter((t) => t.episodes > 0).length === 0 && (
          <p className="muted">暂无记录</p>
        )}
        {stats.topShows
          .filter((t) => t.episodes > 0)
          .map((t) => (
            <div key={t.show.id} className="row between" style={{ margin: '6px 0' }}>
              <span>{t.show.name}</span>
              <span className="muted">{t.episodes} 集 · {t.minutes} 分钟</span>
            </div>
          ))}
        {historyCount > 0 && (
          <p className="muted" style={{ marginTop: 10 }}>
            审计流水共 {historyCount} 条变更记录（history_log）。
          </p>
        )}
      </div>
    </>
  )
}
