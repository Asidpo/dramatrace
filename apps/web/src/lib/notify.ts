import type { Settings } from './settings'

/**
 * 通用通知 webhook：POST JSON {title, body, source}。
 * ntfy 可用其 JSON 发布格式的网关/自建转发；Telegram 等渠道可用
 * 一个小转发服务把该 JSON 转成对应 API。失败静默，不影响主流程。
 */
export async function sendNotify(
  s: Settings,
  title: string,
  body: string,
): Promise<boolean> {
  const url = s.notifyWebhookUrl.trim()
  if (!url) return false
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, body, source: 'dramatrace' }),
    })
    return res.ok
  } catch {
    return false
  }
}
