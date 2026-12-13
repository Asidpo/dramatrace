import { getPb } from './pb'
import type { HistoryLog, PendingRecord, Progress, Show } from './types'

export function isAuthed(): boolean {
  return getPb().authStore.isValid
}

/** MVP：单管理员 = PocketBase 超级管理员账号 */
export async function login(email: string, password: string): Promise<void> {
  // 兼容两种账号：先试普通用户（users），失败再试超级管理员（旧单用户模式）。
  try {
    await getPb().collection('users').authWithPassword(email, password)
  } catch {
    await getPb().collection('_superusers').authWithPassword(email, password)
  }
}

export async function register(email: string, password: string): Promise<void> {
  await getPb().collection('users').create({
    email,
    password,
    passwordConfirm: password,
  })
  await getPb().collection('users').authWithPassword(email, password)
}

export function currentUserId(): string {
  const pb = getPb()
  // 超级管理员的 auth record 不在 users 集合，owner 关系不能指向它，故返回空。
  if (pb.authStore.record?.collectionName === 'users') return pb.authStore.record.id
  return ''
}

export function isSuperuser(): boolean {
  return getPb().authStore.record?.collectionName === '_superusers'
}

export async function listShows(): Promise<Show[]> {
  return getPb().collection('shows').getFullList<Show>({ sort: '-updated' })
}

export async function saveShow(data: Partial<Show>): Promise<Show> {
  const owner = currentUserId()
  return getPb().collection('shows').create(owner && !data.owner ? { ...data, owner } : data)
}

export async function updateShow(id: string, data: Partial<Show>): Promise<Show> {
  return getPb().collection('shows').update(id, data)
}

export async function deleteShow(id: string): Promise<void> {
  await getPb().collection('shows').delete(id)
}

export async function listProgress(showId?: string): Promise<Progress[]> {
  return getPb()
    .collection('progress')
    .getFullList<Progress>({
      filter: showId ? `show="${showId}"` : '',
      sort: '-watched_at',
      expand: 'show',
    })
}

export async function upsertProgress(p: Partial<Progress>): Promise<Progress> {
  const owner = currentUserId()
  const data = owner && !p.owner ? { ...p, owner } : p
  if (data.id) return getPb().collection('progress').update(data.id, data)
  return getPb().collection('progress').create(data)
}

export async function deleteProgress(id: string): Promise<void> {
  await getPb().collection('progress').delete(id)
}

export async function listPending(): Promise<PendingRecord[]> {
  return getPb()
    .collection('pending_records')
    .getFullList<PendingRecord>({ filter: 'status="pending"', sort: '-created', expand: 'show' })
}

export async function updatePending(id: string, data: Partial<PendingRecord>): Promise<PendingRecord> {
  return getPb().collection('pending_records').update(id, data)
}

export function networkError(e: unknown): boolean {
  const err = e as { isAbort?: boolean; originalError?: { code?: string; name?: string } }
  if (err?.isAbort) return true
  const oe = err?.originalError
  return !!oe && (oe.code === 'ERR_NETWORK' || oe.code === 'ECONNREFUSED' || oe.name === 'TypeError')
}

export async function createPending(data: Partial<PendingRecord>): Promise<PendingRecord> {
  const owner = currentUserId()
  return getPb()
    .collection('pending_records')
    .create(owner && !data.owner ? { ...data, owner } : data)
}

export async function listHistory(): Promise<HistoryLog[]> {
  try {
    return await getPb().collection('history_log').getFullList<HistoryLog>({ sort: '-created' })
  } catch {
    // 普通用户无 history_log 读权限时返回空，统计页用 progress 兜底。
    return []
  }
}
