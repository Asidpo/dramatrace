import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { listProgress, listShows, networkError, saveShow, updateShow, upsertProgress } from '../lib/api'
import {
  cacheShows,
  conflictCount,
  flushQueue,
  loadProgressCached,
  loadShowsCached,
  pendingOpsCount,
} from '../lib/offline'
import { getSettings } from '../lib/settings'
import { sendNotify } from '../lib/notify'
import { posterUrl, tmdbSearch, type TmdbShow } from '../lib/tmdb'
import { SHOW_STATUS_LABELS, type Progress, type Show, type ShowStatus } from '../lib/types'

function fmtPosition(seconds?: number): string {
  if (seconds === undefined || seconds === null || seconds <= 0) return '未看'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return h > 0 ? `${h}小时${m}分` : `${m}分钟`
}

function progressPercent(p?: Progress): number | null {
  if (!p?.duration_seconds || !p.position_seconds) return null
  return Math.min(100, Math.round((p.position_seconds / p.duration_seconds) * 100))
}

type StatusFilter = 'all' | ShowStatus
type SortMode = 'updated' | 'name' | 'rating' | 'next'

function AddShowModal({
  existing,
  onClose,
  onAdded,
}: {
  existing: Show[]
  onClose: () => void
  onAdded: () => void
}) {
  const settings = getSettings()
  const [tab, setTab] = useState<'tmdb' | 'manual'>('tmdb')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<TmdbShow[]>([])
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [manualName, setManualName] = useState('')
  const [manualSeasons, setManualSeasons] = useState('')
  const [status, setStatus] = useState<ShowStatus>('watching')

  function duplicateOf(t?: TmdbShow, name?: string): Show | undefined {
    return existing.find(
      (s) =>
        (t && s.tmdb_id && s.tmdb_id === t.id) ||
        (name && s.name.trim().toLowerCase() === name.trim().toLowerCase()),
    )
  }

  async function search() {
    setBusy(true)
    setErr('')
    try {
      setResults(await tmdbSearch(settings, query))
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function add(t: TmdbShow) {
    const dup = duplicateOf(t)
    if (dup) {
      setErr(`「${dup.name}」已经在你的追剧列表里了，不用重复添加。`)
      return
    }
    setBusy(true)
    setErr('')
    try {
      await saveShow({
        name: t.name,
        original_name: t.original_name,
        tmdb_id: t.id,
        first_air_date: t.first_air_date,
        poster_url: posterUrl(settings, t.poster_path),
        overview: t.overview,
        total_seasons: t.number_of_seasons,
        status,
        source: 'tmdb',
      })
      onAdded()
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  async function addManual() {
    if (!manualName.trim()) return
    const dup = duplicateOf(undefined, manualName)
    if (dup) {
      setErr(`「${dup.name}」已经在你的追剧列表里了，不用重复添加。`)
      return
    }
    setBusy(true)
    setErr('')
    try {
      await saveShow({
        name: manualName.trim(),
        total_seasons: manualSeasons ? Number(manualSeasons) : undefined,
        status,
        source: 'manual',
      })
      onAdded()
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="row between">
          <h3 style={{ margin: 0 }}>添加剧集</h3>
          <button className="ghost" onClick={onClose}>✕</button>
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className={tab === 'tmdb' ? '' : 'secondary'} onClick={() => setTab('tmdb')}>
            TMDB 搜索
          </button>
          <button className={tab === 'manual' ? '' : 'secondary'} onClick={() => setTab('manual')}>
            手动添加
          </button>
          <select
            aria-label="添加后状态"
            value={status}
            onChange={(e) => setStatus(e.target.value as ShowStatus)}
            style={{ width: 'auto' }}
          >
            {Object.entries(SHOW_STATUS_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>

        {tab === 'tmdb' ? (
          <>
            <label>剧名</label>
            <div className="row">
              <input
                className="grow"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && search()}
                placeholder="例如：三体、开端"
              />
              <button onClick={search} disabled={busy}>搜索</button>
            </div>
            {err && <p className="error">{err}</p>}
            <div className="search-results" style={{ marginTop: 12 }}>
              {results.map((t) => {
                const dup = duplicateOf(t)
                return (
                  <div key={t.id} className="card list-item row" onClick={() => void add(t)}>
                    {t.poster_path && (
                      <img className="poster" src={posterUrl(settings, t.poster_path, 'w200')} alt="" />
                    )}
                    <div className="grow">
                      <div style={{ fontWeight: 600 }}>
                        {t.name} {dup && <span className="badge warn">已在列表</span>}
                      </div>
                      <div className="muted">
                        {t.original_name && t.original_name !== t.name ? `${t.original_name} · ` : ''}
                        {t.first_air_date?.slice(0, 4) ?? ''}
                        {t.number_of_seasons ? ` · ${t.number_of_seasons} 季` : ''}
                      </div>
                    </div>
                  </div>
                )
              })}
              {!busy && !results.length && <p className="muted">输入剧名后点击搜索</p>}
            </div>
          </>
        ) : (
          <>
            <label>剧名</label>
            <input value={manualName} onChange={(e) => setManualName(e.target.value)} />
            <label>总季数（可选）</label>
            <input
              type="number"
              min={1}
              value={manualSeasons}
              onChange={(e) => setManualSeasons(e.target.value)}
            />
            <div style={{ marginTop: 18 }}>
              <button onClick={addManual} disabled={busy || !manualName.trim()}>
                添加
              </button>
            </div>
            {err && <p className="error">{err}</p>}
          </>
        )}
      </div>
    </div>
  )
}

export default function Library() {
  const nav = useNavigate()
  const [shows, setShows] = useState<Show[]>([])
  const [progress, setProgress] = useState<Progress[]>([])
  const [offline, setOffline] = useState(false)
  const [conflicts, setConflicts] = useState(0)
  const [showModal, setShowModal] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [pending, setPending] = useState(0)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [sort, setSort] = useState<SortMode>('updated')
  const [bulkMode, setBulkMode] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  async function refresh() {
    try {
      const [s, p] = await Promise.all([listShows(), listProgress()])
      setShows(s)
      setProgress(p)
      setOffline(false)
      await cacheShows(s)
    } catch (e) {
      if (networkError(e)) {
        setOffline(true)
        setShows(await loadShowsCached())
        setProgress(await loadProgressCached())
      }
    }
    try {
      await flushQueue()
    } catch {
      /* 忽略同步失败，下次再试 */
    }
    setConflicts(await conflictCount())
    setPending(await pendingOpsCount())
    setLoaded(true)
  }

  useEffect(() => {
    void refresh()
    const t = setInterval(() => void refresh(), 30000)
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName
      if (e.key === '/' && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      clearInterval(t)
      window.removeEventListener('keydown', onKey)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const latestByShow = useMemo(() => {
    const map = new Map<string, Progress>()
    for (const p of progress) {
      const cur = map.get(p.show)
      if (!cur || (p.watched_at ?? '') > (cur.watched_at ?? '')) map.set(p.show, p)
    }
    return map
  }, [progress])

  const continueWatching = useMemo(
    () =>
      shows
        .filter((s) => (s.status || 'watching') === 'watching' && latestByShow.has(s.id))
        .sort((a, b) =>
          (latestByShow.get(b.id)?.watched_at ?? '').localeCompare(
            latestByShow.get(a.id)?.watched_at ?? '',
          ),
        )
        .slice(0, 6),
    [shows, latestByShow],
  )

  useEffect(() => {
    const settings = getSettings()
    if (!settings.notifyOnNewEpisode || !settings.notifyWebhookUrl) return
    const today = new Date().toISOString().slice(0, 10)
    const todays = shows.filter((x) => x.next_episode_air_date === today)
    if (!todays.length) return
    const key = `dramatrace_notified_${today}`
    if (localStorage.getItem(key)) return
    localStorage.setItem(key, '1')
    void sendNotify(
      settings,
      '剧迹：今天有新集更新',
      todays.map((x) => x.name).join('、'),
    )
  }, [shows])

  const upcoming = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10)
    return shows
      .filter((s) => s.next_episode_air_date && s.next_episode_air_date >= today)
      .sort((a, b) => (a.next_episode_air_date ?? '').localeCompare(b.next_episode_air_date ?? ''))
      .slice(0, 8)
  }, [shows])

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = shows.filter((s) => {
      if (filter !== 'all' && (s.status || 'watching') !== filter) return false
      if (!q) return true
      return (
        s.name.toLowerCase().includes(q) ||
        (s.original_name ?? '').toLowerCase().includes(q) ||
        (s.notes ?? '').toLowerCase().includes(q)
      )
    })
    switch (sort) {
      case 'name':
        return list.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
      case 'rating':
        return list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0))
      case 'next':
        return list.sort((a, b) =>
          (a.next_episode_air_date ?? '9999').localeCompare(b.next_episode_air_date ?? '9999'),
        )
      default:
        return list
    }
  }, [shows, query, filter, sort])

  async function quickStatus(s: Show, status: ShowStatus) {
    const patch: Partial<Show> = { status }
    if (status === 'completed' && !s.finished_at) patch.finished_at = new Date().toISOString()
    if (status === 'watching' && !s.started_at) patch.started_at = new Date().toISOString()
    setShows((prev) => prev.map((x) => (x.id === s.id ? { ...x, ...patch } : x)))
    try {
      await updateShow(s.id, patch)
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
      void refresh()
    }
  }

  async function quickRating(s: Show, rating: number) {
    setShows((prev) => prev.map((x) => (x.id === s.id ? { ...x, rating } : x)))
    try {
      await updateShow(s.id, { rating })
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
      void refresh()
    }
  }

  async function plusOne(s: Show) {
    const latest = latestByShow.get(s.id)
    try {
      await upsertProgress({
        show: s.id,
        season_number: latest?.season_number ?? 1,
        episode_number: (latest?.episode_number ?? 0) + 1,
        position_seconds: 0,
        device: latest?.device ?? 'web',
        watched_at: new Date().toISOString(),
        episode_completed: true,
        source: 'manual',
        manually_edited: true,
      })
      if ((s.status || 'watching') === 'want') await quickStatus(s, 'watching')
      setMsg(`已记录《${s.name}》下一集`)
      await refresh()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }

  function randomPick() {
    const want = shows.filter((s) => s.status === 'want')
    if (!want.length) {
      setMsg('「想看」列表是空的，先添加几部想看的剧吧。')
      return
    }
    const pick = want[Math.floor(Math.random() * want.length)]
    nav(`/show/${pick.id}`)
  }

  async function bulkStatus(status: ShowStatus) {
    const ids = [...selected]
    if (!ids.length) return
    setMsg('')
    try {
      await Promise.all(ids.map((id) => updateShow(id, { status })))
      setSelected(new Set())
      setBulkMode(false)
      await refresh()
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }

  function toggleSelected(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <>
      <div className="row between">
        <h1 className="page-title" style={{ margin: '8px 0' }}>我的追剧</h1>
        <div className="row">
          <button className="secondary" onClick={randomPick}>🎲 随机选一部</button>
          <button onClick={() => setShowModal(true)}>＋ 添加剧</button>
        </div>
      </div>
      {offline && (
        <div className="card" style={{ border: '1px solid var(--warn)' }}>
          离线模式：显示本地缓存，新记录会先保存在本地，联网后自动同步。
        </div>
      )}
      {conflicts > 0 && (
        <div className="card" style={{ border: '1px solid var(--danger)' }}>
          {conflicts} 条离线记录与服务端冲突，请在「设置 → 离线队列」处理。
        </div>
      )}
      {pending > 0 && <p className="muted">{pending} 条记录待同步</p>}
      {msg && <p className="muted">{msg}</p>}

      {continueWatching.length > 0 && (
        <>
          <div className="section-title">继续观看</div>
          <div className="poster-row">
            {continueWatching.map((s) => {
              const latest = latestByShow.get(s.id)
              const pct = progressPercent(latest)
              return (
                <div key={s.id} className="poster-card" onClick={() => nav(`/show/${s.id}`)}>
                  {s.poster_url ? (
                    <img src={s.poster_url} alt="" />
                  ) : (
                    <div className="poster-fallback">{s.name.slice(0, 2)}</div>
                  )}
                  <div className="poster-card-name">{s.name}</div>
                  <div className="muted">
                    S{latest?.season_number}E{latest?.episode_number}
                    {pct !== null ? ` · ${pct}%` : ''}
                  </div>
                  {pct !== null && (
                    <div className="progress-bar"><span style={{ width: `${pct}%` }} /></div>
                  )}
                </div>
              )
            })}
          </div>
        </>
      )}

      {upcoming.length > 0 && (
        <>
          <div className="section-title">即将更新</div>
          {upcoming.map((s) => (
            <div key={s.id} className="card list-item row" onClick={() => nav(`/show/${s.id}`)}>
              <div className="grow">
                <strong>{s.name}</strong>
                <span className="muted">
                  {' '}· {s.next_episode_air_date}
                  {s.next_episode_season
                    ? ` · S${s.next_episode_season}E${s.next_episode_number}`
                    : ''}
                  {s.next_episode_name ? ` · ${s.next_episode_name}` : ''}
                </span>
              </div>
              <span className="badge ok">更新</span>
            </div>
          ))}
        </>
      )}

      <div className="row" style={{ margin: '14px 0 10px' }}>
        <input
          ref={searchRef}
          className="grow"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索剧名/备注（按 / 快速聚焦）"
        />
        <select
          aria-label="排序"
          value={sort}
          onChange={(e) => setSort(e.target.value as SortMode)}
          style={{ width: 'auto' }}
        >
          <option value="updated">最近更新</option>
          <option value="name">名称</option>
          <option value="rating">评分</option>
          <option value="next">更新日期</option>
        </select>
        <button
          className={bulkMode ? '' : 'secondary'}
          onClick={() => { setBulkMode(!bulkMode); setSelected(new Set()) }}
        >
          批量
        </button>
      </div>
      <div className="row chip-row">
        {(['all', 'want', 'watching', 'completed', 'dropped'] as StatusFilter[]).map((f) => (
          <button
            key={f}
            className={filter === f ? 'chip active' : 'chip'}
            onClick={() => setFilter(f)}
          >
            {f === 'all' ? '全部' : SHOW_STATUS_LABELS[f]}
            {' '}
            {f === 'all'
              ? shows.length
              : shows.filter((s) => (s.status || 'watching') === f).length}
          </button>
        ))}
      </div>

      {bulkMode && (
        <div className="card row" style={{ flexWrap: 'wrap' }}>
          <span className="muted">已选 {selected.size} 部，改为：</span>
          {(Object.keys(SHOW_STATUS_LABELS) as ShowStatus[]).map((st) => (
            <button key={st} className="secondary" onClick={() => void bulkStatus(st)}>
              {SHOW_STATUS_LABELS[st]}
            </button>
          ))}
        </div>
      )}

      {loaded && !shows.length && (
        <div className="card">
          <p style={{ marginTop: 0 }}>还没有剧。可以这样开始：</p>
          <p className="muted">
            1. 点右上角「＋ 添加剧」，用 TMDB 搜索或手动添加；<br />
            2. 在设置里填 TMDB API Key 后能自动补海报和下一集日期；<br />
            3. 也可以到「设置 → 数据」导入 Trakt/CSV/JSON。
          </p>
          <button onClick={() => setShowModal(true)}>添加第一部剧</button>
        </div>
      )}
      {loaded && shows.length > 0 && !visible.length && (
        <p className="muted">没有符合当前搜索/筛选的剧，换个关键词或状态试试。</p>
      )}

      {visible.map((s) => {
        const latest = latestByShow.get(s.id)
        const pct = progressPercent(latest)
        const status = (s.status || 'watching') as ShowStatus
        return (
          <div
            key={s.id}
            className="card list-item row"
            onClick={() => (bulkMode ? toggleSelected(s.id) : nav(`/show/${s.id}`))}
          >
            {bulkMode && (
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                checked={selected.has(s.id)}
                onChange={() => toggleSelected(s.id)}
                onClick={(e) => e.stopPropagation()}
              />
            )}
            {s.poster_url && <img className="poster" src={s.poster_url} alt="" />}
            <div className="grow">
              <div style={{ fontWeight: 600 }}>
                {s.name} <span className="badge">{SHOW_STATUS_LABELS[status]}</span>
              </div>
              <div className="muted">
                {s.first_air_date?.slice(0, 4) ? `${s.first_air_date.slice(0, 4)} · ` : ''}
                {s.total_seasons ? `${s.total_seasons} 季` : ''}
                {s.total_episodes ? ` · 共 ${s.total_episodes} 集` : ''}
                {s.source === 'manual' ? ' · 手动添加' : ''}
                {s.next_episode_air_date ? ` · 下一集 ${s.next_episode_air_date}` : ''}
              </div>
              {latest && (
                <div style={{ marginTop: 6 }}>
                  <span className="badge">
                    S{latest.season_number}E{latest.episode_number} · {fmtPosition(latest.position_seconds)}
                    {pct !== null ? ` · ${pct}%` : ''}
                  </span>{' '}
                  {latest.episode_completed && <span className="badge ok">本集看完</span>}
                  {latest.show_completed && <span className="badge ok">已完结</span>}
                  {latest.source === 'auto' && <span className="badge auto">自动</span>}
                </div>
              )}
              {!bulkMode && (
                <div
                  className="row quick-actions"
                  onClick={(e) => e.stopPropagation()}
                >
                  <select
                    aria-label="快速改状态"
                    value={status}
                    onChange={(e) => void quickStatus(s, e.target.value as ShowStatus)}
                    style={{ width: 'auto', padding: '4px 8px' }}
                  >
                    {Object.entries(SHOW_STATUS_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>{v}</option>
                    ))}
                  </select>
                  <span className="stars" aria-label="评分">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        className="star"
                        title={`${n} 星`}
                        onClick={() => void quickRating(s, s.rating === n ? 0 : n)}
                      >
                        {(s.rating ?? 0) >= n ? '★' : '☆'}
                      </button>
                    ))}
                  </span>
                  <button className="secondary small" onClick={() => void plusOne(s)}>
                    ＋1集
                  </button>
                </div>
              )}
            </div>
            <span className="muted">›</span>
          </div>
        )
      })}

      {showModal && (
        <AddShowModal
          existing={shows}
          onClose={() => setShowModal(false)}
          onAdded={() => void refresh()}
        />
      )}
    </>
  )
}
