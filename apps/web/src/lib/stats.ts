import type { Progress, Show } from './types'

export interface Stats {
  showCount: number
  episodeCount: number
  completedEpisodes: number
  totalMinutes: number
  byStatus: Record<string, number>
  byDevice: Record<string, number>
  byMonth: Array<{ month: string; episodes: number; minutes: number }>
  topShows: Array<{ show: Show; episodes: number; minutes: number }>
  avgRating: number | null
}

export function computeStats(shows: Show[], progress: Progress[]): Stats {
  const byStatus: Record<string, number> = {}
  for (const s of shows) {
    const k = s.status || 'watching'
    byStatus[k] = (byStatus[k] ?? 0) + 1
  }
  const byDevice: Record<string, number> = {}
  const monthMap = new Map<string, { episodes: number; minutes: number }>()
  const perShow = new Map<string, { episodes: number; minutes: number }>()
  let totalSeconds = 0
  for (const p of progress) {
    byDevice[p.device] = (byDevice[p.device] ?? 0) + 1
    const minutes = Math.round((p.duration_seconds || p.position_seconds || 0) / 60)
    totalSeconds += p.duration_seconds || p.position_seconds || 0
    const month = (p.watched_at ?? '').slice(0, 7)
    if (month) {
      const m = monthMap.get(month) ?? { episodes: 0, minutes: 0 }
      m.episodes += 1
      m.minutes += minutes
      monthMap.set(month, m)
    }
    const ps = perShow.get(p.show) ?? { episodes: 0, minutes: 0 }
    ps.episodes += 1
    ps.minutes += minutes
    perShow.set(p.show, ps)
  }
  const rated = shows.filter((s) => (s.rating ?? 0) > 0)
  return {
    showCount: shows.length,
    episodeCount: progress.length,
    completedEpisodes: progress.filter((p) => p.episode_completed).length,
    totalMinutes: Math.round(totalSeconds / 60),
    byStatus,
    byDevice,
    byMonth: [...monthMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-12)
      .map(([month, v]) => ({ month, ...v })),
    topShows: shows
      .map((show) => ({ show, ...(perShow.get(show.id) ?? { episodes: 0, minutes: 0 }) }))
      .sort((a, b) => b.episodes - a.episodes)
      .slice(0, 10),
    avgRating: rated.length
      ? Math.round((rated.reduce((a, s) => a + (s.rating ?? 0), 0) / rated.length) * 10) / 10
      : null,
  }
}
