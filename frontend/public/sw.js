/* 알림 수신 전용 서비스 워커: 인증 API나 게시글은 캐시하지 않습니다. */
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))

// Only same-origin, known party routes may be opened from an untrusted payload.
function safePath(input) {
  if (typeof input !== 'string') return '/account/groups'
  if (input === '/' || input === '/notifications') return input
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

// Device-local preference shared with the settings page. No API response or credentials are cached.
const displayCache = 'partysync-push-display-v1'
const displayKey = '/__partysync__/push-display-mode'
const importantEvents = new Set(['RECRUITMENT_CREATED', 'RECRUITMENT_CHANGED', 'RECRUITMENT_FULL', 'RECRUITMENT_START'])
const eventLabels = {
  RECRUITMENT_CREATED: '새 모임 투표', RECRUITMENT_CHANGED: '모임 일정 변경',
  RECRUITMENT_FULL: '모임 정원 충족', RECRUITMENT_START: '모임 시작 알림',
  RECRUITMENT_UNANSWERED: '모임 투표 미응답', RECRUITMENT_CLOSED: '모임 투표 마감',
  BOARD_POLL_CREATED: '새 게시판 투표', BOARD_POLL_CLOSED: '게시판 투표 마감',
  NOTICE_NEW: '고정 공지', COMMENT_NEW: '새 댓글', SCHEDULE_CHANGED: '일정 변경',
  WEEKLY_CHECK: '이번 주 일정 확인',
}
const summaryLimit = 100
const overflowIdLimit = 256
async function displayMode() {
  try {
    const cache = await caches.open(displayCache)
    const value = await (await cache.match(displayKey))?.text()
    if (value === 'individual' || value === 'summary') return value
  } catch { /* A blocked preference store must not block notification delivery. */ }
  return 'balanced'
}
function summaryEntry(message) {
  // Legacy servers and malformed payloads retain individual delivery.
  if (typeof message.event !== 'string' || !Object.hasOwn(eventLabels, message.event) ||
      typeof message.scope !== 'string' || !/^(account|guest):[1-9][0-9]*$/.test(message.scope) ||
      typeof message.tag !== 'string' || !/^(schedule|recruitment|engagement):[A-Za-z0-9:_-]{1,120}$/.test(message.tag) ||
      typeof message.group !== 'string' || !/^(multiple|[1-9][0-9]*)$/.test(message.group) ||
      typeof message.party !== 'string' || !message.party.trim()) return null
  return { id: message.tag, group: message.group, party: Array.from(message.party.trim()).slice(0, 16).join(''), event: message.event }
}
function summaryBody(entries) {
  const groups = new Map()
  for (const entry of entries) {
    if (!groups.has(entry.group)) groups.set(entry.group, { party: entry.party, counts: new Map() })
    const group = groups.get(entry.group)
    group.party = entry.party
    group.counts.set(entry.event, (group.counts.get(entry.event) || 0) + 1)
  }
  const lines = Array.from(groups.values()).slice(0, 3).map(group =>
    group.party + ' · ' + Array.from(group.counts).map(([event, count]) =>
      eventLabels[event] + (count > 1 ? ' ' + count + '건' : '')).join(', '))
  if (groups.size > 3) lines.push('외 ' + (groups.size - 3) + '개 파티')
  return lines.join('\n') + '\n전체 알림함에서 확인해 주세요.'
}
function savedEntries(notification) {
  const saved = notification?.data?.summary
  return Array.isArray(saved) ? saved.slice(0, summaryLimit).filter(e =>
    e && typeof e.id === 'string' && typeof e.group === 'string' &&
    typeof e.party === 'string' && typeof e.event === 'string' && Object.hasOwn(eventLabels, e.event)) : []
}
function savedOverflowIds(notification) {
  const saved = notification?.data?.overflowIds
  return Array.isArray(saved) ? saved.filter(id => typeof id === 'string').slice(-overflowIdLimit) : []
}
function refreshExisting(notification, scope) {
  // A user-visible push must still display a notification. Reuse its original
  // tag, content and route; never create another card or change the count.
  return self.registration.showNotification(notification.title, {
    body: notification.body, icon: notificationIcon, badge: notificationBadge,
    tag: notification.tag, renotify: false,
    data: { ...notification.data, url: safePath(notification.data?.url), scope },
  })
}
async function displayPush(message) {
  const url = safePath(message.url)
  const title = messageText(message.title, 'PartySync 알림')
  const options = { body: messageText(message.body, '파티에 새로운 소식이 있어요.'),
    icon: notificationIcon, badge: notificationBadge, data: { url } }
  if (typeof message.tag === 'string' && message.tag.trim() && !message.tag.startsWith('partysync:summary:')) options.tag = message.tag
  const entry = summaryEntry(message)
  if (!entry) return self.registration.showNotification(title, options)
  const scope = message.scope
  options.data.scope = scope
  options.data.eventId = entry.id
  try {
    // Look across both card types BEFORE applying the current display mode.
    // Server tags are globally unique per delivery; the unscoped-tag match
    // supports individual cards created by the previous worker version.
    const tag = 'partysync:summary:v1:' + scope
    const active = await self.registration.getNotifications()
    const current = active.find(n => n.tag === tag)
    let entries = savedEntries(current)
    let overflowIds = savedOverflowIds(current)
    const individual = active.find(n => n.tag === entry.id &&
      (n.data?.scope == null || n.data.scope === scope))
    // If refreshing a known duplicate fails, do not fall back to a new
    // individual card. The original notification already exists.
    if (individual) return refreshExisting(individual, scope)
    if (entries.some(e => e.id === entry.id) || overflowIds.includes(entry.id)) {
      return refreshExisting(current, scope)
    }

    const mode = await displayMode()
    if (mode === 'individual' || (mode === 'balanced' && importantEvents.has(entry.event))) {
      return await self.registration.showNotification(title, options)
    }

    // The active OS notification is the only aggregation state. Dismissing it
    // resets the next push to one without relying on notificationclose support.
    if (entries.length < summaryLimit) entries = [...entries, entry]
    else overflowIds = [...overflowIds, entry.id].slice(-overflowIdLimit)
    if (entries.length === 1) {
      return await self.registration.showNotification(title, { ...options, tag,
        renotify: false, data: { url, scope, summary: entries } })
    }
    const count = entries.length === summaryLimit ? '99+' : String(entries.length)
    return await self.registration.showNotification('새로운 소식 ' + count + '건', {
      ...options, tag, renotify: false, body: entries.length === summaryLimit ? '많은 소식이 도착했어요. 전체 알림함에서 확인해 주세요.' : summaryBody(entries),
      data: { url: '/notifications', scope, summary: entries, overflowIds },
    })
  } catch {
    // Browsers unable to enumerate or update notifications still show the event.
    return self.registration.showNotification(title, options)
  }
}

// Push events can overlap while awaiting browser APIs. Serialize read/replace
// operations within the worker, and keep it alive until each display completes.
let displayQueue = Promise.resolve()
self.addEventListener('push', event => {
  let message = {}
  try {
    const parsed = event.data?.json()
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) message = parsed
  } catch { /* A malformed payload still produces a visible notification. */ }
  const work = displayQueue.then(() => displayPush(message))
  displayQueue = work.catch(() => {})
  event.waitUntil(work)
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
