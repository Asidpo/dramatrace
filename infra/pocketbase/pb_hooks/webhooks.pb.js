/// <reference path="../pb_data/types.d.ts" />

// 媒体服务器 webhook 入口（Jellyfin / Emby / Plex / 通用）。
// 安全：必须在服务端环境变量设置 DRAMATRACE_WEBHOOK_TOKEN，
// 请求头 X-Dramatrace-Token（或 Authorization: Bearer / ?token=）须与之相等；
// 未配置 token 时接口返回 503，不会裸奔。播放事件只生成 pending_records
// 待审核记录，不直接改进度，手动编辑保护与审核流程保持不变。
// 可选环境变量：DRAMATRACE_NOTIFY_WEBHOOK_URL（新待审核通知）、
// DRAMATRACE_WEBHOOK_OWNER_ID（普通用户模式下记录归属）。
// 每个 handler 自包含（PocketBase 执行器 VM 不共享顶层函数）。

routerAdd('POST', '/api/dramatrace/webhooks/jellyfin', (e) => {
  const expected = $os.getenv('DRAMATRACE_WEBHOOK_TOKEN')
  if (!expected) {
    return e.json(503, { ok: false, error: 'webhook token not configured on server' })
  }
  const auth = e.request.header.get('Authorization') || ''
  const provided =
    e.request.header.get('X-Dramatrace-Token') ||
    (auth.indexOf('Bearer ') === 0 ? auth.slice(7) : '') ||
    e.request.url.query().get('token') ||
    ''
  if (provided !== expected) {
    return e.json(401, { ok: false, error: 'invalid token' })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (err) {
    return e.json(400, { ok: false, error: 'invalid json body' })
  }
  // Plex sends multipart with a JSON "payload" field in some setups.
  if (typeof body.payload === 'string') {
    try { body = JSON.parse(body.payload) } catch (err) { /* keep original */ }
  }

  const source = 'jellyfin'
  const item = body.Item || body.Metadata || body.item || {}
  const playback = body.PlaybackInfo || body.playback || {}
  const eventName = String(
    body.NotificationType || body.Event || body.event || body.type || 'playback',
  )
  const lowerEvent = eventName.toLowerCase()
  const accepted =
    lowerEvent.indexOf('playback') >= 0 ||
    lowerEvent.indexOf('scrobble') >= 0 ||
    lowerEvent.indexOf('media.') === 0 ||
    lowerEvent === 'playback' ||
    !!body.title || !!body.show_name || !!body.SeriesName
  if (!accepted) {
    return e.json(200, { ok: true, ignored: true, event: eventName })
  }

  const title = String(
    body.SeriesName || item.SeriesName || item.grandparentTitle ||
    body.show_name || body.title || item.Name || item.title || '',
  ).trim()
  const season = Number(
    body.SeasonNumber ?? item.ParentIndexNumber ?? item.parentIndex ??
    body.season ?? body.season_number ?? 1,
  ) || 1
  const episode = Number(
    body.EpisodeNumber ?? item.IndexNumber ?? item.index ??
    body.episode ?? body.episode_number ?? 0,
  ) || 0
  if (!title || !episode) {
    return e.json(422, { ok: false, error: 'missing series title or episode number', event: eventName })
  }

  const ticksToSeconds = (ticks) => Math.round(Number(ticks || 0) / 10000000)
  let position = Number(body.position_seconds ?? body.positionSeconds ?? 0) || 0
  if (!position) {
    position = ticksToSeconds(
      body.PlaybackPositionTicks ?? playback.PositionTicks ?? item.PlaybackPositionTicks,
    )
  }
  if (!position && item.viewOffset) position = Math.round(Number(item.viewOffset) / 1000)

  const providerIds = item.ProviderIds || item.providerIds || {}
  const tmdbId = Number(body.tmdb_id ?? providerIds.Tmdb ?? providerIds.tmdb ?? 0) || 0

  let show = null
  try {
    if (tmdbId) {
      show = $app.findFirstRecordByFilter('shows', 'tmdb_id = {:id}', { id: tmdbId })
    }
  } catch (err) { show = null }
  if (!show) {
    try {
      show = $app.findFirstRecordByFilter(
        'shows',
        'name = {:title} || original_name = {:title}',
        { title: title },
      )
    } catch (err) { show = null }
  }

  const day = new Date().toISOString().slice(0, 10)
  const positionBucket = Math.floor(position / 60)
  const dedupKey = [source, show ? show.id : title, season, episode, day, positionBucket]
    .join(':')
    .slice(0, 200)

  try {
    const existing = $app.findFirstRecordByFilter(
      'pending_records', 'dedup_key = {:key}', { key: dedupKey },
    )
    if (existing) return e.json(200, { ok: true, duplicate: true, id: existing.id })
  } catch (err) { /* not found, continue */ }

  const collection = $app.findCollectionByNameOrId('pending_records')
  const entry = new Record(collection)
  if (show) entry.set('show', show.id)
  entry.set('source_plugin', source)
  entry.set('raw_payload', body)
  entry.set('parsed', {
    text: title + ' S' + season + 'E' + episode,
    title: title,
    event: eventName,
    tmdb_id: tmdbId || null,
  })
  entry.set('match_season', season)
  entry.set('match_episode', episode)
  entry.set('match_position_seconds', position)
  entry.set('confidence', show ? 0.95 : 0.6)
  entry.set('dedup_key', dedupKey)
  entry.set('status', 'pending')
  const ownerId = $os.getenv('DRAMATRACE_WEBHOOK_OWNER_ID')
  if (ownerId) {
    try { entry.set('owner', ownerId) } catch (err) { /* owner field optional */ }
  }
  $app.save(entry)

  const notifyUrl = $os.getenv('DRAMATRACE_NOTIFY_WEBHOOK_URL')
  if (notifyUrl) {
    try {
      $http.send({
        url: notifyUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '剧迹：有新的待审核记录',
          body: title + ' S' + season + 'E' + episode + '（来自 ' + source + '）',
          source: 'dramatrace',
        }),
        timeout: 10,
      })
    } catch (err) {
      console.error('notify webhook failed:', err)
    }
  }

  return e.json(201, {
    ok: true,
    id: entry.id,
    matched: !!show,
    show: show ? show.getString('name') : null,
    season: season,
    episode: episode,
    position_seconds: position,
  })
})

routerAdd('POST', '/api/dramatrace/webhooks/emby', (e) => {
  const expected = $os.getenv('DRAMATRACE_WEBHOOK_TOKEN')
  if (!expected) {
    return e.json(503, { ok: false, error: 'webhook token not configured on server' })
  }
  const auth = e.request.header.get('Authorization') || ''
  const provided =
    e.request.header.get('X-Dramatrace-Token') ||
    (auth.indexOf('Bearer ') === 0 ? auth.slice(7) : '') ||
    e.request.url.query().get('token') ||
    ''
  if (provided !== expected) {
    return e.json(401, { ok: false, error: 'invalid token' })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (err) {
    return e.json(400, { ok: false, error: 'invalid json body' })
  }
  // Plex sends multipart with a JSON "payload" field in some setups.
  if (typeof body.payload === 'string') {
    try { body = JSON.parse(body.payload) } catch (err) { /* keep original */ }
  }

  const source = 'emby'
  const item = body.Item || body.Metadata || body.item || {}
  const playback = body.PlaybackInfo || body.playback || {}
  const eventName = String(
    body.NotificationType || body.Event || body.event || body.type || 'playback',
  )
  const lowerEvent = eventName.toLowerCase()
  const accepted =
    lowerEvent.indexOf('playback') >= 0 ||
    lowerEvent.indexOf('scrobble') >= 0 ||
    lowerEvent.indexOf('media.') === 0 ||
    lowerEvent === 'playback' ||
    !!body.title || !!body.show_name || !!body.SeriesName
  if (!accepted) {
    return e.json(200, { ok: true, ignored: true, event: eventName })
  }

  const title = String(
    body.SeriesName || item.SeriesName || item.grandparentTitle ||
    body.show_name || body.title || item.Name || item.title || '',
  ).trim()
  const season = Number(
    body.SeasonNumber ?? item.ParentIndexNumber ?? item.parentIndex ??
    body.season ?? body.season_number ?? 1,
  ) || 1
  const episode = Number(
    body.EpisodeNumber ?? item.IndexNumber ?? item.index ??
    body.episode ?? body.episode_number ?? 0,
  ) || 0
  if (!title || !episode) {
    return e.json(422, { ok: false, error: 'missing series title or episode number', event: eventName })
  }

  const ticksToSeconds = (ticks) => Math.round(Number(ticks || 0) / 10000000)
  let position = Number(body.position_seconds ?? body.positionSeconds ?? 0) || 0
  if (!position) {
    position = ticksToSeconds(
      body.PlaybackPositionTicks ?? playback.PositionTicks ?? item.PlaybackPositionTicks,
    )
  }
  if (!position && item.viewOffset) position = Math.round(Number(item.viewOffset) / 1000)

  const providerIds = item.ProviderIds || item.providerIds || {}
  const tmdbId = Number(body.tmdb_id ?? providerIds.Tmdb ?? providerIds.tmdb ?? 0) || 0

  let show = null
  try {
    if (tmdbId) {
      show = $app.findFirstRecordByFilter('shows', 'tmdb_id = {:id}', { id: tmdbId })
    }
  } catch (err) { show = null }
  if (!show) {
    try {
      show = $app.findFirstRecordByFilter(
        'shows',
        'name = {:title} || original_name = {:title}',
        { title: title },
      )
    } catch (err) { show = null }
  }

  const day = new Date().toISOString().slice(0, 10)
  const positionBucket = Math.floor(position / 60)
  const dedupKey = [source, show ? show.id : title, season, episode, day, positionBucket]
    .join(':')
    .slice(0, 200)

  try {
    const existing = $app.findFirstRecordByFilter(
      'pending_records', 'dedup_key = {:key}', { key: dedupKey },
    )
    if (existing) return e.json(200, { ok: true, duplicate: true, id: existing.id })
  } catch (err) { /* not found, continue */ }

  const collection = $app.findCollectionByNameOrId('pending_records')
  const entry = new Record(collection)
  if (show) entry.set('show', show.id)
  entry.set('source_plugin', source)
  entry.set('raw_payload', body)
  entry.set('parsed', {
    text: title + ' S' + season + 'E' + episode,
    title: title,
    event: eventName,
    tmdb_id: tmdbId || null,
  })
  entry.set('match_season', season)
  entry.set('match_episode', episode)
  entry.set('match_position_seconds', position)
  entry.set('confidence', show ? 0.95 : 0.6)
  entry.set('dedup_key', dedupKey)
  entry.set('status', 'pending')
  const ownerId = $os.getenv('DRAMATRACE_WEBHOOK_OWNER_ID')
  if (ownerId) {
    try { entry.set('owner', ownerId) } catch (err) { /* owner field optional */ }
  }
  $app.save(entry)

  const notifyUrl = $os.getenv('DRAMATRACE_NOTIFY_WEBHOOK_URL')
  if (notifyUrl) {
    try {
      $http.send({
        url: notifyUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '剧迹：有新的待审核记录',
          body: title + ' S' + season + 'E' + episode + '（来自 ' + source + '）',
          source: 'dramatrace',
        }),
        timeout: 10,
      })
    } catch (err) {
      console.error('notify webhook failed:', err)
    }
  }

  return e.json(201, {
    ok: true,
    id: entry.id,
    matched: !!show,
    show: show ? show.getString('name') : null,
    season: season,
    episode: episode,
    position_seconds: position,
  })
})

routerAdd('POST', '/api/dramatrace/webhooks/plex', (e) => {
  const expected = $os.getenv('DRAMATRACE_WEBHOOK_TOKEN')
  if (!expected) {
    return e.json(503, { ok: false, error: 'webhook token not configured on server' })
  }
  const auth = e.request.header.get('Authorization') || ''
  const provided =
    e.request.header.get('X-Dramatrace-Token') ||
    (auth.indexOf('Bearer ') === 0 ? auth.slice(7) : '') ||
    e.request.url.query().get('token') ||
    ''
  if (provided !== expected) {
    return e.json(401, { ok: false, error: 'invalid token' })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (err) {
    return e.json(400, { ok: false, error: 'invalid json body' })
  }
  // Plex sends multipart with a JSON "payload" field in some setups.
  if (typeof body.payload === 'string') {
    try { body = JSON.parse(body.payload) } catch (err) { /* keep original */ }
  }

  const source = 'plex'
  const item = body.Item || body.Metadata || body.item || {}
  const playback = body.PlaybackInfo || body.playback || {}
  const eventName = String(
    body.NotificationType || body.Event || body.event || body.type || 'playback',
  )
  const lowerEvent = eventName.toLowerCase()
  const accepted =
    lowerEvent.indexOf('playback') >= 0 ||
    lowerEvent.indexOf('scrobble') >= 0 ||
    lowerEvent.indexOf('media.') === 0 ||
    lowerEvent === 'playback' ||
    !!body.title || !!body.show_name || !!body.SeriesName
  if (!accepted) {
    return e.json(200, { ok: true, ignored: true, event: eventName })
  }

  const title = String(
    body.SeriesName || item.SeriesName || item.grandparentTitle ||
    body.show_name || body.title || item.Name || item.title || '',
  ).trim()
  const season = Number(
    body.SeasonNumber ?? item.ParentIndexNumber ?? item.parentIndex ??
    body.season ?? body.season_number ?? 1,
  ) || 1
  const episode = Number(
    body.EpisodeNumber ?? item.IndexNumber ?? item.index ??
    body.episode ?? body.episode_number ?? 0,
  ) || 0
  if (!title || !episode) {
    return e.json(422, { ok: false, error: 'missing series title or episode number', event: eventName })
  }

  const ticksToSeconds = (ticks) => Math.round(Number(ticks || 0) / 10000000)
  let position = Number(body.position_seconds ?? body.positionSeconds ?? 0) || 0
  if (!position) {
    position = ticksToSeconds(
      body.PlaybackPositionTicks ?? playback.PositionTicks ?? item.PlaybackPositionTicks,
    )
  }
  if (!position && item.viewOffset) position = Math.round(Number(item.viewOffset) / 1000)

  const providerIds = item.ProviderIds || item.providerIds || {}
  const tmdbId = Number(body.tmdb_id ?? providerIds.Tmdb ?? providerIds.tmdb ?? 0) || 0

  let show = null
  try {
    if (tmdbId) {
      show = $app.findFirstRecordByFilter('shows', 'tmdb_id = {:id}', { id: tmdbId })
    }
  } catch (err) { show = null }
  if (!show) {
    try {
      show = $app.findFirstRecordByFilter(
        'shows',
        'name = {:title} || original_name = {:title}',
        { title: title },
      )
    } catch (err) { show = null }
  }

  const day = new Date().toISOString().slice(0, 10)
  const positionBucket = Math.floor(position / 60)
  const dedupKey = [source, show ? show.id : title, season, episode, day, positionBucket]
    .join(':')
    .slice(0, 200)

  try {
    const existing = $app.findFirstRecordByFilter(
      'pending_records', 'dedup_key = {:key}', { key: dedupKey },
    )
    if (existing) return e.json(200, { ok: true, duplicate: true, id: existing.id })
  } catch (err) { /* not found, continue */ }

  const collection = $app.findCollectionByNameOrId('pending_records')
  const entry = new Record(collection)
  if (show) entry.set('show', show.id)
  entry.set('source_plugin', source)
  entry.set('raw_payload', body)
  entry.set('parsed', {
    text: title + ' S' + season + 'E' + episode,
    title: title,
    event: eventName,
    tmdb_id: tmdbId || null,
  })
  entry.set('match_season', season)
  entry.set('match_episode', episode)
  entry.set('match_position_seconds', position)
  entry.set('confidence', show ? 0.95 : 0.6)
  entry.set('dedup_key', dedupKey)
  entry.set('status', 'pending')
  const ownerId = $os.getenv('DRAMATRACE_WEBHOOK_OWNER_ID')
  if (ownerId) {
    try { entry.set('owner', ownerId) } catch (err) { /* owner field optional */ }
  }
  $app.save(entry)

  const notifyUrl = $os.getenv('DRAMATRACE_NOTIFY_WEBHOOK_URL')
  if (notifyUrl) {
    try {
      $http.send({
        url: notifyUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '剧迹：有新的待审核记录',
          body: title + ' S' + season + 'E' + episode + '（来自 ' + source + '）',
          source: 'dramatrace',
        }),
        timeout: 10,
      })
    } catch (err) {
      console.error('notify webhook failed:', err)
    }
  }

  return e.json(201, {
    ok: true,
    id: entry.id,
    matched: !!show,
    show: show ? show.getString('name') : null,
    season: season,
    episode: episode,
    position_seconds: position,
  })
})

routerAdd('POST', '/api/dramatrace/pending', (e) => {
  const expected = $os.getenv('DRAMATRACE_WEBHOOK_TOKEN')
  if (!expected) {
    return e.json(503, { ok: false, error: 'webhook token not configured on server' })
  }
  const auth = e.request.header.get('Authorization') || ''
  const provided =
    e.request.header.get('X-Dramatrace-Token') ||
    (auth.indexOf('Bearer ') === 0 ? auth.slice(7) : '') ||
    e.request.url.query().get('token') ||
    ''
  if (provided !== expected) {
    return e.json(401, { ok: false, error: 'invalid token' })
  }

  let body = {}
  try {
    body = e.requestInfo().body || {}
  } catch (err) {
    return e.json(400, { ok: false, error: 'invalid json body' })
  }
  // Plex sends multipart with a JSON "payload" field in some setups.
  if (typeof body.payload === 'string') {
    try { body = JSON.parse(body.payload) } catch (err) { /* keep original */ }
  }

  const source = 'generic'
  const item = body.Item || body.Metadata || body.item || {}
  const playback = body.PlaybackInfo || body.playback || {}
  const eventName = String(
    body.NotificationType || body.Event || body.event || body.type || 'playback',
  )
  const lowerEvent = eventName.toLowerCase()
  const accepted =
    lowerEvent.indexOf('playback') >= 0 ||
    lowerEvent.indexOf('scrobble') >= 0 ||
    lowerEvent.indexOf('media.') === 0 ||
    lowerEvent === 'playback' ||
    !!body.title || !!body.show_name || !!body.SeriesName
  if (!accepted) {
    return e.json(200, { ok: true, ignored: true, event: eventName })
  }

  const title = String(
    body.SeriesName || item.SeriesName || item.grandparentTitle ||
    body.show_name || body.title || item.Name || item.title || '',
  ).trim()
  const season = Number(
    body.SeasonNumber ?? item.ParentIndexNumber ?? item.parentIndex ??
    body.season ?? body.season_number ?? 1,
  ) || 1
  const episode = Number(
    body.EpisodeNumber ?? item.IndexNumber ?? item.index ??
    body.episode ?? body.episode_number ?? 0,
  ) || 0
  if (!title || !episode) {
    return e.json(422, { ok: false, error: 'missing series title or episode number', event: eventName })
  }

  const ticksToSeconds = (ticks) => Math.round(Number(ticks || 0) / 10000000)
  let position = Number(body.position_seconds ?? body.positionSeconds ?? 0) || 0
  if (!position) {
    position = ticksToSeconds(
      body.PlaybackPositionTicks ?? playback.PositionTicks ?? item.PlaybackPositionTicks,
    )
  }
  if (!position && item.viewOffset) position = Math.round(Number(item.viewOffset) / 1000)

  const providerIds = item.ProviderIds || item.providerIds || {}
  const tmdbId = Number(body.tmdb_id ?? providerIds.Tmdb ?? providerIds.tmdb ?? 0) || 0

  let show = null
  try {
    if (tmdbId) {
      show = $app.findFirstRecordByFilter('shows', 'tmdb_id = {:id}', { id: tmdbId })
    }
  } catch (err) { show = null }
  if (!show) {
    try {
      show = $app.findFirstRecordByFilter(
        'shows',
        'name = {:title} || original_name = {:title}',
        { title: title },
      )
    } catch (err) { show = null }
  }

  const day = new Date().toISOString().slice(0, 10)
  const positionBucket = Math.floor(position / 60)
  const dedupKey = [source, show ? show.id : title, season, episode, day, positionBucket]
    .join(':')
    .slice(0, 200)

  try {
    const existing = $app.findFirstRecordByFilter(
      'pending_records', 'dedup_key = {:key}', { key: dedupKey },
    )
    if (existing) return e.json(200, { ok: true, duplicate: true, id: existing.id })
  } catch (err) { /* not found, continue */ }

  const collection = $app.findCollectionByNameOrId('pending_records')
  const entry = new Record(collection)
  if (show) entry.set('show', show.id)
  entry.set('source_plugin', source)
  entry.set('raw_payload', body)
  entry.set('parsed', {
    text: title + ' S' + season + 'E' + episode,
    title: title,
    event: eventName,
    tmdb_id: tmdbId || null,
  })
  entry.set('match_season', season)
  entry.set('match_episode', episode)
  entry.set('match_position_seconds', position)
  entry.set('confidence', show ? 0.95 : 0.6)
  entry.set('dedup_key', dedupKey)
  entry.set('status', 'pending')
  const ownerId = $os.getenv('DRAMATRACE_WEBHOOK_OWNER_ID')
  if (ownerId) {
    try { entry.set('owner', ownerId) } catch (err) { /* owner field optional */ }
  }
  $app.save(entry)

  const notifyUrl = $os.getenv('DRAMATRACE_NOTIFY_WEBHOOK_URL')
  if (notifyUrl) {
    try {
      $http.send({
        url: notifyUrl,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: '剧迹：有新的待审核记录',
          body: title + ' S' + season + 'E' + episode + '（来自 ' + source + '）',
          source: 'dramatrace',
        }),
        timeout: 10,
      })
    } catch (err) {
      console.error('notify webhook failed:', err)
    }
  }

  return e.json(201, {
    ok: true,
    id: entry.id,
    matched: !!show,
    show: show ? show.getString('name') : null,
    season: season,
    episode: episode,
    position_seconds: position,
  })
})

