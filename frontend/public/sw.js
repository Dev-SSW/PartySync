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
  const schedule = /^\/groups\/[1-9]\d*(?:\/calendar)?\?date=\d{4}-\d{2}-\d{2}$/
  const calendar = /^\/groups\/[1-9]\d*\/calendar$/
  const poll = /^\/groups\/[1-9]\d*\?view=recruitment$/
  return base.test(input) || detail.test(input) || calendar.test(input) || schedule.test(input) || poll.test(input) ? input : '/account/groups'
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
const importantEvents = new Set(['INSTANT_RECRUITMENT','RECRUITMENT_CREATED', 'RECRUITMENT_CHANGED', 'RECRUITMENT_START', 'RECRUITMENT_CONFIRMED', 'RECRUITMENT_SUCCESS', 'RECRUITMENT_CANCELLED'])
const eventLabels = {
  INSTANT_RECRUITMENT: '즉석 모집',
  RECRUITMENT_CONFIRMED: '모임 확정', RECRUITMENT_SUCCESS: '모임 확정', RECRUITMENT_CANCELLED: '모집 취소·중단',
  RECRUITMENT_CREATED: '새 모임 투표', RECRUITMENT_CHANGED: '모임 일정 변경',
  RECRUITMENT_FULL: '모임 정원 충족', RECRUITMENT_START: '모임 시작 알림',
  RECRUITMENT_UNANSWERED: '모임 투표 미응답', RECRUITMENT_CLOSED: '모임 투표 마감',
  BOARD_POLL_CREATED: '새 게시판 투표', BOARD_POLL_CLOSED: '게시판 투표 마감',
  NOTICE_NEW: '고정 공지', COMMENT_NEW: '새 댓글', SCHEDULE_CHANGED: '일정 변경',
  WEEKLY_CHECK: '이번 주 일정 확인',
}
const summaryLimit = 100
const snapshotCache = 'partysync-push-active-v2'
const snapshotLifetime = 2 * 60 * 60 * 1000
const validScope = value => typeof value === 'string' && /^(account|guest):[1-9][0-9]*$/.test(value)
const recentSnapshots = new Map()
let lastSnapshotPrune = 0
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
      !validScope(message.scope) ||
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
    const event = entry.event === 'RECRUITMENT_SUCCESS' ? 'RECRUITMENT_CONFIRMED' : entry.event
    group.counts.set(event, (group.counts.get(event) || 0) + 1)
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
  return Array.isArray(saved) ? [...new Set(saved.filter(id => typeof id === 'string'))] : []
}
function cardSnapshot(notification, now) {
  return { title: notification.title, body: notification.body, tag: notification.tag,
    data: notification.data,
    confirmedAt: Number.isFinite(notification.confirmedAt) ? notification.confirmedAt : now }
}
function freshSnapshotCards(snapshot, now) {
  if (!Array.isArray(snapshot?.cards) || !(snapshot.expiresAt > now)) return []
  // Old v2 snapshots had a shared expiry. Do not renew it during migration.
  return snapshot.cards.filter(card => card && typeof card.tag === 'string')
    .map(card => cardSnapshot(card, snapshot.expiresAt - snapshotLifetime))
    .filter(card => card.confirmedAt + snapshotLifetime > now)
}
function belongsToScope(notification, scope, eventId) {
  return notification.tag === 'partysync:summary:v1:' + scope ||
    notification.data?.scope === scope ||
    (notification.tag === eventId && notification.data?.scope == null)
}
function snapshotKey(scope) {
  return '/__partysync__/push-active/' + encodeURIComponent(scope)
}
async function pruneSnapshots(cache, now) {
  // Expired fallback content is also physically removed on subsequent activity.
  // The browser provides no autonomous Cache Storage TTL.
  if (now - lastSnapshotPrune < 10 * 60 * 1000 || typeof cache.keys !== 'function') return
  lastSnapshotPrune = now
  for (const key of await cache.keys()) {
    const response = await cache.match(key)
    const expiresAt = Number(response?.headers.get('x-partysync-expires-at'))
    if (!Number.isFinite(expiresAt) || expiresAt <= now) await cache.delete(key)
  }
}
async function rememberActive(scope, cards) {
  const now = Date.now()
  for (const [key, value] of recentSnapshots) {
    if (value.expiresAt <= now) recentSnapshots.delete(key)
  }
  const fresh = cards.map(card => cardSnapshot(card, now))
    .filter(card => card.confirmedAt + snapshotLifetime > now)
  const snapshot = { expiresAt: fresh.length
    ? Math.max(...fresh.map(card => card.confirmedAt)) + snapshotLifetime
    : now + snapshotLifetime, cards: fresh }
  // Keep an empty in-memory observation as a tombstone. A failed persistent
  // delete must not immediately reload the dismissed card in this worker.
  recentSnapshots.set(scope, snapshot)
  // This is only a short-lived fallback for a failed OS query, not the source
  // of truth for counting or deciding whether an OS card is still active.
  try {
    const cache = await caches.open(snapshotCache)
    // Persist an empty observation as well, so a successful write supersedes
    // an earlier snapshot even if deleting the cache entry is unavailable.
    const key = snapshotKey(scope)
    try {
      await cache.put(key, new Response(JSON.stringify(snapshot), {
        headers: { 'x-partysync-expires-at': String(snapshot.expiresAt) },
      }))
    } catch {
      // A failed overwrite must not leave a superseded snapshot available
      // after a worker restart, especially after an observed dismissal.
      try { await cache.delete(key) } catch { /* Both persistence operations failed. */ }
    }
    await pruneSnapshots(cache, now)
  } catch { /* Storage failures must not block delivery. */ }
}
async function lastKnownActive(scope) {
  const now = Date.now()
  const cached = recentSnapshots.get(scope)
  if (cached?.expiresAt > now) return freshSnapshotCards(cached, now)
  try {
    const cache = await caches.open(snapshotCache)
    const response = await cache.match(snapshotKey(scope))
    if (response) {
      const snapshot = await response.json()
      if (snapshot?.expiresAt > now && Array.isArray(snapshot.cards)) {
        return freshSnapshotCards(snapshot, now).filter(card => belongsToScope(card, scope, null))
      }
      await cache.delete(snapshotKey(scope))
    }
  } catch { /* No reliable fallback available. */ }
  return null
}
async function readActive(scope, eventId) {
  const tag = 'partysync:summary:v1:' + scope
  try {
    const cards = await self.registration.getNotifications()
    return { cards: cards.filter(card => belongsToScope(card, scope, eventId)), observed: true }
  } catch {
    // Tag queries are independent observations. In particular, an empty
    // successful result is authoritative even if the other tag query fails.
    const tags = [tag, eventId]
    const results = await Promise.allSettled(tags.map(async requestedTag =>
      self.registration.getNotifications({ tag: requestedTag })))
    const prior = await lastKnownActive(scope)
    const found = results.flatMap((result, index) => {
      const requestedTag = tags[index]
      const candidates = result.status === 'fulfilled' ? result.value : (prior || [])
      return candidates.filter(card =>
        card.tag === requestedTag && belongsToScope(card, scope, eventId))
    })
    // Keep unrelated snapshots at their original confirmation time. They
    // are not evidence for the current event or for a fresh aggregation.
    const others = (prior || []).filter(card => !tags.includes(card.tag))
    const observed = results.every(result => result.status === 'fulfilled')
    return { cards: found, observed, others }
  }
}
function existingOptions(notification, scope) {
  return { body: notification.body, icon: notificationIcon, badge: notificationBadge,
    tag: notification.tag, renotify: false,
    data: { ...notification.data, url: safePath(notification.data?.url), scope } }
}
async function showAndRemember(title, options, scope, active, others = []) {
  try {
    await self.registration.showNotification(title, options)
  } catch (error) {
    // Preserve query results even if rendering fails: a confirmed absence
    // must not be lost merely because the next notification could not display.
    await rememberActive(scope, [...others, ...active])
    throw error
  }
  await rememberActive(scope, [...others, ...active.filter(card => card.tag !== options.tag),
    { title, body: options.body, tag: options.tag, data: options.data }])
}
function expiredInstantPush(message) {
  // Only transient instant-recruitment creation/full pushes carry an absolute deadline.
  // Closure events and older payloads remain compatible.
  if (message.expiresAt == null) return false
  const expiresAt = Number(message.expiresAt)
  return !Number.isFinite(expiresAt) || expiresAt <= Date.now()
}
async function displayPush(message) {
  if (expiredInstantPush(message)) return
  const originalUrl = safePath(message.url)
  // Legacy schedule payloads pointed at the party root before Home was added.
  const url = (message.event === 'SCHEDULE_CHANGED' || message.event === 'WEEKLY_CHECK') && /^\/groups\/[1-9]\d*$/.test(originalUrl)
    ? originalUrl + '/calendar' : originalUrl
  const title = messageText(message.title, 'PartySync 알림')
  const options = { body: messageText(message.body, '파티에 새로운 소식이 있어요.'),
    icon: notificationIcon, badge: notificationBadge, data: { url } }
  if (validScope(message.scope)) options.data.scope = message.scope
  if (typeof message.tag === 'string' && message.tag.trim() && !message.tag.startsWith('partysync:summary:')) options.tag = message.tag
  const entry = summaryEntry(message)
  if (!entry) return self.registration.showNotification(title, options)
  const scope = message.scope
  options.data.eventId = entry.id
  const { cards: active, observed, others } = await readActive(scope, entry.id)
  if (expiredInstantPush(message)) return
  const tag = 'partysync:summary:v1:' + scope
  const current = active.find(n => n.tag === tag)
  let entries = savedEntries(current)
  let overflowIds = savedOverflowIds(current)
  const individual = active.find(n => n.tag === entry.id &&
    (n.data?.scope == null || n.data.scope === scope))
  // On a failed query, use only a known matching card; do not trust a stale
  // snapshot for counting a new event that may arrive after dismissal.
  if (individual) return showAndRemember(individual.title, existingOptions(individual, scope), scope, active, others)
  if (entries.some(e => e.id === entry.id) || overflowIds.includes(entry.id)) {
    return showAndRemember(current.title, existingOptions(current, scope), scope, active, others)
  }

  // Both requested tags must be observed before aggregating a new event.
  // A partial failure also takes the individual fallback to avoid extending
  // a possibly stale summary or counting an unseen individual card twice.
  if (!observed) return showAndRemember(title, options, scope, active, others)

  const mode = await displayMode()
  if (expiredInstantPush(message)) return
  const separate = mode === 'individual' || (mode === 'balanced' && importantEvents.has(entry.event))
  // Old saturated cards did not retain all overflow IDs. For unknown general
  // events keep the original summary until dismissal. Never swallow a possible
  // new important event that the current mode requires to be individual.
  const incomplete = !!current && entries.length === summaryLimit &&
    (current.data?.summaryVersion !== 2 || current.data?.incomplete === true)
  if (incomplete && !(separate && importantEvents.has(entry.event))) {
    const preserved = existingOptions(current, scope)
    preserved.data = { ...preserved.data, summaryVersion: 2, incomplete: true,
      summary: entries, overflowIds }
    return showAndRemember(current.title, preserved, scope, active, others)
  }

  if (separate) {
    return showAndRemember(title, options, scope, active, others)
  }

  // The active OS notification is the normal aggregation state. The 99+
  // display limit does not truncate event identity. Store IDs, not additional
  // party names or bodies, beyond the first 100 entries.
  if (entries.length < summaryLimit) entries = [...entries, entry]
  else overflowIds = [...overflowIds, entry.id]
  let summaryOptions
  let summaryTitle
  if (entries.length === 1) {
    summaryTitle = title
    summaryOptions = { ...options, tag, renotify: false,
      data: { url, scope, summaryVersion: 2, summary: entries, overflowIds } }
  } else {
    const count = entries.length === summaryLimit ? '99+' : String(entries.length)
    summaryTitle = '새로운 소식 ' + count + '건'
    summaryOptions = { ...options, tag, renotify: false,
      body: entries.length === summaryLimit ? '많은 소식이 도착했어요. 전체 알림함에서 확인해 주세요.' : summaryBody(entries),
      data: { url: '/notifications', scope, summaryVersion: 2, summary: entries, overflowIds } }
  }
  try {
    return await showAndRemember(summaryTitle, summaryOptions, scope, active, others)
  } catch {
    // If the browser refuses additional notification data (e.g. a platform
    // size limit), keep the original complete summary and display this new
    // event separately. Its unique tag remains eligible for deduplication.
    return showAndRemember(title, options, scope, active, others)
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

async function forgetClosed(notification) {
  const scope = notification.data?.scope ||
    (typeof notification.tag === 'string' ? /^partysync:summary:v1:((?:account|guest):[1-9][0-9]*)$/.exec(notification.tag)?.[1] : null)
  if (typeof scope !== 'string' || !/^(account|guest):[1-9][0-9]*$/.test(scope)) return
  try {
    const active = await self.registration.getNotifications()
    await rememberActive(scope, active.filter(card => belongsToScope(card, scope, null)))
  } catch {
    // A close/click is direct evidence that this card may no longer be active.
    // Discard the fallback for its tag rather than resurrecting it.
    const prior = await lastKnownActive(scope)
    // Even an unreadable snapshot must be superseded or invalidated. The
    // user's close is known; an inaccessible old cache is not evidence.
    await rememberActive(scope, (prior || []).filter(card => card.tag !== notification.tag))
  }
}
function queueClosed(notification) {
  const work = displayQueue.then(() => forgetClosed(notification))
  displayQueue = work.catch(() => {})
  return work
}
self.addEventListener('notificationclose', event => event.waitUntil(queueClosed(event.notification)))

async function askWindow(client, message, expected) {
  if (typeof MessageChannel === 'undefined') return false
  const channel = new MessageChannel()
  try {
    return await new Promise(resolve => {
      const finish = matched => { clearTimeout(timer); channel.port1.close(); resolve(matched) }
      const timer = setTimeout(() => finish(false), 650)
      channel.port1.onmessage = event => finish(event.data === expected)
      try { client.postMessage(message, [channel.port2]) }
      catch { finish(false) }
    })
  } finally { channel.port2.close() }
}

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const cleanup = queueClosed(event.notification)
  const path = safePath(event.notification.data?.url)
  const scope = event.notification.data?.scope
  const url = new URL(path, self.location.origin).href
  event.waitUntil(Promise.all([cleanup, (async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const sameOrigin = windows.filter(client => {
      try { return new URL(client.url).origin === self.location.origin }
      catch { return false }
    })
    if (!sameOrigin.length) return self.clients.openWindow(url)
    if (validScope(scope)) {
      const matches = await Promise.all(sameOrigin.map(client =>
        askWindow(client, { type: 'partysync:notification-scope', scope, path }, 'matching-scope')))
      const eligible = sameOrigin.filter((_, index) => matches[index])
      const target = eligible.find(client => client.url === url) || eligible[0]
      if (target?.url === url) return target.focus()
      if (target && await askWindow(target, { type: 'partysync:notification-navigation', path, scope }, 'handled'))
        return target.focus()
      return self.clients.openWindow(new URL('/notifications', self.location.origin).href)
    }

    const target = sameOrigin.find(client => client.url === url) || sameOrigin[0]
    await target.focus()
    if (target.url === url) return
    // React Router can navigate without remounting the app or losing unsaved state.
    // A legacy tab without the handler falls back to WindowClient.navigate.
    const acknowledged = await askWindow(target, { type: 'partysync:notification-navigation', path }, 'handled')
    if (!acknowledged && target.navigate) {
      const navigated = await target.navigate(url)
      if (navigated) await navigated.focus()
    }
  })()]))
})
