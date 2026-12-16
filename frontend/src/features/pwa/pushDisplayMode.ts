export type PushDisplayMode = 'individual' | 'balanced' | 'summary'
export const displayCache = 'partysync-push-display-v1'
export const displayKey = '/__partysync__/push-display-mode'

export async function readPushDisplayMode(): Promise<PushDisplayMode> {
  const cache = await caches.open(displayCache)
  const value = await (await cache.match(displayKey))?.text()
  return value === 'individual' || value === 'summary' ? value : 'balanced'
}
export async function savePushDisplayMode(mode: PushDisplayMode): Promise<void> {
  const cache = await caches.open(displayCache)
  await cache.put(displayKey, new Response(mode))
}
