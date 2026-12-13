import type { PendingRecord, Progress, Show, ShowStatus } from './types'

export interface ExportBundle {
  app: 'dramatrace'
  version: 1
  exported_at: string
  shows: Show[]
  progress: Progress[]
}

export interface ImportItem {
  title: string
  tmdb_id?: number
  season?: number
  episode?: number
  position_seconds?: number
  watched_at?: string
  status?: ShowStatus
  rating?: number
  source: string
}

export function downloadFile(name: string, content: string, type = 'application/json'): void {
  const blob = new Blob([content], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

export function exportJson(shows: Show[], progress: Progress[]): string {
  const bundle: ExportBundle = {
    app: 'dramatrace',
    version: 1,
    exported_at: new Date().toISOString(),
    shows,
    progress,
  }
  return JSON.stringify(bundle, null, 2)
}

function csvCell(v: unknown): string {
  const s = v === undefined || v === null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function exportCsv(shows: Show[], progress: Progress[]): string {
  const byId = new Map(shows.map((s) => [s.id, s]))
  const head = [
    'title', 'tmdb_id', 'status', 'rating', 'season', 'episode',
    'position_seconds', 'duration_seconds', 'device', 'watched_at',
    'episode_completed', 'show_completed', 'note',
  ]
  const lines = [head.join(',')]
  if (!progress.length) {
    for (const s of shows) {
      lines.push([s.name, s.tmdb_id ?? '', s.status ?? '', s.rating ?? ''].map(csvCell).join(','))
    }
  }
  for (const p of progress) {
    const s = byId.get(p.show)
    lines.push(
      [
        s?.name ?? '', s?.tmdb_id ?? '', s?.status ?? '', s?.rating ?? '',
        p.season_number, p.episode_number, p.position_seconds ?? '',
        p.duration_seconds ?? '', p.device, p.watched_at,
        p.episode_completed ? 1 : '', p.show_completed ? 1 : '', p.note ?? '',
      ].map(csvCell).join(','),
    )
  }
  return '﻿' + lines.join('\n')
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const src = text.replace(/^﻿/, '')
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = '' }
    else if (ch !== '\r') cell += ch
  }
  if (cell || row.length) { row.push(cell); rows.push(row) }
  if (!rows.length) return []
  const head = rows[0].map((h) => h.trim().toLowerCase())
  return rows.slice(1).filter((r) => r.some((c) => c.trim())).map((r) => {
    const obj: Record<string, string> = {}
    head.forEach((h, i) => { obj[h] = (r[i] ?? '').trim() })
    return obj
  })
}

function toStatus(v: unknown): ShowStatus | undefined {
  const s = String(v ?? '').toLowerCase()
  if (['want', 'watchlist', '想看'].includes(s)) return 'want'
  if (['watching', '在追'].includes(s)) return 'watching'
  if (['completed', 'watched', '看完'].includes(s)) return 'completed'
  if (['dropped', '弃剧'].includes(s)) return 'dropped'
  return undefined
}

function num(v: unknown): number | undefined {
  const n = Number(v)
  return v !== '' && v !== undefined && v !== null && Number.isFinite(n) ? n : undefined
}

/**
 * 解析导入文件，支持：
 * - DramaTrace 导出的 JSON（shows + progress）
 * - Trakt 导出 JSON（watched 数组 / history 数组 / watchlist，含 show.ids.tmdb、seasons/episodes）
 * - 通用 CSV（title/name, tmdb_id, season, episode, watched_at, status, rating 等列名）
 */
export function parseImport(text: string, filename: string): ImportItem[] {
  const items: ImportItem[] = []
  if (/\.csv$/i.test(filename) || (!text.trim().startsWith('{') && !text.trim().startsWith('['))) {
    for (const r of parseCsv(text)) {
      const title = r.title || r.name || r.show || r['剧名'] || ''
      if (!title) continue
      items.push({
        title,
        tmdb_id: num(r.tmdb_id ?? r.tmdb),
        season: num(r.season ?? r.season_number),
        episode: num(r.episode ?? r.episode_number),
        position_seconds: num(r.position_seconds),
        watched_at: r.watched_at || r.watched || undefined,
        status: toStatus(r.status),
        rating: num(r.rating),
        source: 'csv-import',
      })
    }
    return items
  }

  const data = JSON.parse(text) as Record<string, unknown> | unknown[]

  // DramaTrace 自有格式
  if (!Array.isArray(data) && data.app === 'dramatrace') {
    const shows = (data.shows ?? []) as Show[]
    const progress = (data.progress ?? []) as Progress[]
    const byId = new Map(shows.map((s) => [s.id, s]))
    const seen = new Set<string>()
    for (const p of progress) {
      const s = byId.get(p.show)
      if (!s) continue
      seen.add(s.id)
      items.push({
        title: s.name, tmdb_id: s.tmdb_id,
        season: p.season_number, episode: p.episode_number,
        position_seconds: p.position_seconds, watched_at: p.watched_at,
        status: s.status || undefined, rating: s.rating,
        source: 'dramatrace-import',
      })
    }
    for (const s of shows) {
      if (!seen.has(s.id)) {
        items.push({
          title: s.name, tmdb_id: s.tmdb_id,
          status: s.status || undefined, rating: s.rating,
          source: 'dramatrace-import',
        })
      }
    }
    return items
  }

  // Trakt 风格：数组元素含 show {title, ids:{tmdb}}，可能带 seasons[].episodes[] 或 episode
  const arr = (Array.isArray(data) ? data : (data.watched ?? data.history ?? data.watchlist ?? [])) as Array<Record<string, unknown>>
  for (const entry of arr) {
    const show = (entry.show ?? entry) as Record<string, unknown>
    const title = String(show.title ?? show.name ?? '')
    if (!title) continue
    const ids = (show.ids ?? {}) as Record<string, unknown>
    const tmdb = num(ids.tmdb ?? show.tmdb_id)
    const seasons = entry.seasons as Array<Record<string, unknown>> | undefined
    if (Array.isArray(seasons) && seasons.length) {
      for (const season of seasons) {
        const eps = (season.episodes ?? []) as Array<Record<string, unknown>>
        for (const ep of eps) {
          items.push({
            title, tmdb_id: tmdb,
            season: num(season.number), episode: num(ep.number),
            watched_at: typeof ep.last_watched_at === 'string' ? ep.last_watched_at : undefined,
            source: 'trakt-import',
          })
        }
      }
      continue
    }
    const ep = entry.episode as Record<string, unknown> | undefined
    items.push({
      title, tmdb_id: tmdb,
      season: ep ? num(ep.season) : num(entry.season),
      episode: ep ? num(ep.number) : num(entry.episode),
      watched_at: typeof entry.watched_at === 'string' ? entry.watched_at : undefined,
      status: entry.listed_at ? 'want' : undefined,
      rating: num(entry.rating) ? Math.round((num(entry.rating) ?? 0) / 2) : undefined,
      source: 'trakt-import',
    })
  }
  return items
}

function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n')
}

/** 由 shows 的下一集播出日期生成 iCalendar，可导入手机日历。 */
export function buildIcs(shows: Show[]): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z'
  const events = shows
    .filter((s) => s.next_episode_air_date)
    .map((s) => {
      const day = (s.next_episode_air_date ?? '').replace(/-/g, '')
      const ep = s.next_episode_season && s.next_episode_number
        ? ` S${s.next_episode_season}E${s.next_episode_number}` : ''
      const name = s.next_episode_name ? ` ${s.next_episode_name}` : ''
      return [
        'BEGIN:VEVENT',
        `UID:dramatrace-${s.id}-${day}@dramatrace.local`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${day}`,
        `SUMMARY:${icsEscape(`${s.name}${ep}${name} 更新`)}`,
        'END:VEVENT',
      ].join('\r\n')
    })
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DramaTrace//Next Episode//ZH', ...events, 'END:VCALENDAR'].join('\r\n')
}

export function pendingDedupKey(item: ImportItem, showId?: string): string {
  return [
    item.source, showId ?? item.tmdb_id ?? item.title,
    item.season ?? '', item.episode ?? '', item.watched_at ?? '',
  ].join(':').slice(0, 200)
}

export type { PendingRecord }
