/* 알림 수신 전용 서비스 워커: 인증 API나 게시글은 캐시하지 않습니다. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

// Only same-origin, known party routes may be opened from an untrusted payload.
function safePath(input) {
  if (typeof input !== 'string') return '/account/groups'
  if (input === '/') return '/'
  if (input === '/' || /^\/groups\/[1-9][0-9]*\/posts$/.test(input)) return input
  const base = /^\/groups\/[1-9]\d*$/
  const detail = /^\/groups\/[1-9]\d*\/(?:recruitments\/[1-9]\d*|posts\/[1-9]\d*|lounge)$/
  const schedule = /^\/groups\/[1-9]\d*\?date=\d{4}-\d{2}-\d{2}$/
  const poll = /^\/groups\/[1-9]\d*\?view=recruitment$/
  return base.test(input) || detail.test(input) || schedule.test(input) || poll.test(input) ? input : '/account/groups'
}

// Every user-visible Web Push uses the approved monochrome PartySync glyph.
// The card icon has a purple contrast background; the status-bar badge keeps
// the original transparent silhouette. Never take an icon/image from a payload.
const notificationIcon = '/icons/notification-icon-96.png?v=monochrome-20261215'
const notificationBadge = '/icons/notification-badge-96.png?v=monochrome-20261215'
const messageText = (value, fallback) => typeof value === 'string' && value.trim() ? value : fallback

self.addEventListener('push', event => {
  let message = {}
  try {
    const parsed = event.data?.json()
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) message = parsed
  } catch { /* A malformed payload still produces a visible notification. */ }
  const url = safePath(message.url)
  // No open window, foreground polling, login/API request, or app startup is required.
  const options = {
    body: messageText(message.body, '파티에 새로운 소식이 있어요.'),
    icon: notificationIcon,
    badge: notificationBadge,
    data: { url },
  }
  // Missing tags must not collapse unrelated alerts into a generic notification.
  if (typeof message.tag === 'string' && message.tag.trim()) options.tag = message.tag
  event.waitUntil(self.registration.showNotification(messageText(message.title, 'PartySync 알림'), options))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const path = event.notification.data?.url
  const url = new URL(safePath(path), self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    // Reuse any same-origin PartySync window, not only an identical page URL.
    // Exact matches take priority; an open tab should not be duplicated for a new path.
    const target = windows.find(client => client.url === url) ||
      windows.find(client => {
        try { return new URL(client.url).origin === self.location.origin }
        catch { return false }
      })
    if (!target) return self.clients.openWindow(url)
    await target.focus()
    if (target.url === url) return
    // React Router can navigate without remounting the app or losing unsaved state.
    // A legacy tab without the handler falls back to WindowClient.navigate.
    let acknowledged = false
    if (typeof MessageChannel !== 'undefined') {
      const channel = new MessageChannel()
      try {
        acknowledged = await new Promise(resolve => {
          const timer = setTimeout(() => { channel.port1.close(); resolve(false) }, 650)
          channel.port1.onmessage = event => {
            clearTimeout(timer)
            channel.port1.close()
            resolve(event.data === 'handled')
          }
          try { target.postMessage({ type: 'partysync:notification-navigation', path: safePath(path) }, [channel.port2]) }
          catch { clearTimeout(timer); channel.port1.close(); resolve(false) }
        })
      } finally { channel.port2.close() }
    }
    if (!acknowledged && target.navigate) {
      const navigated = await target.navigate(url)
      if (navigated) await navigated.focus()
    }
  })())
})
