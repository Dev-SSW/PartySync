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

self.addEventListener('push', event => {
  let message = {}
  try { message = event.data?.json() || {} } catch { /* 잘못된 데이터에도 사용자에게 알림을 표시한다. */ }
  const url = safePath(message.url)
  event.waitUntil(self.registration.showNotification(message.title || 'PartySync 일정 알림', {
    body: message.body || '파티원의 일정이 변경되었어요.',
    icon: '/icons/icon-192.png?v=approved-20261204',
    badge: '/icons/icon-192.png?v=approved-20261204',
    tag: message.tag || 'partysync-schedule',
    data: { url },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const path = event.notification.data?.url
  const url = new URL(safePath(path), self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const target = windows.find(client => client.url === url)
    if (target) return target.focus()
    return self.clients.openWindow(url)
  })())
})
).test(input)) return input
  const base = /^\/groups\/[1-9]\d*$/
  const detail = /^\/groups\/[1-9]\d*\/(?:recruitments\/[1-9]\d*|posts\/[1-9]\d*|lounge)$/
  const schedule = /^\/groups\/[1-9]\d*\?date=\d{4}-\d{2}-\d{2}$/
  const poll = /^\/groups\/[1-9]\d*\?view=recruitment$/
  return base.test(input) || detail.test(input) || schedule.test(input) || poll.test(input) ? input : '/account/groups'
}

self.addEventListener('push', event => {
  let message = {}
  try { message = event.data?.json() || {} } catch { /* 잘못된 데이터에도 사용자에게 알림을 표시한다. */ }
  const url = safePath(message.url)
  event.waitUntil(self.registration.showNotification(message.title || 'PartySync 일정 알림', {
    body: message.body || '파티원의 일정이 변경되었어요.',
    icon: '/icons/icon-192.png?v=approved-20261204',
    badge: '/icons/icon-192.png?v=approved-20261204',
    tag: message.tag || 'partysync-schedule',
    data: { url },
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const path = event.notification.data?.url
  const url = new URL(safePath(path), self.location.origin).href
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const target = windows.find(client => client.url === url)
    if (target) return target.focus()
    return self.clients.openWindow(url)
  })())
})
