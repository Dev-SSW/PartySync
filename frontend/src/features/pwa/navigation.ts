/**
 * Android installed PWA only. Normal mobile browsers, desktop and iOS
 * continue to use their browser/native history behavior unchanged.
 */
export function isAndroidStandalonePwa(): boolean {
  return typeof window !== 'undefined'
    && /Android/i.test(navigator.userAgent)
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches
}

export type TabLocation = { pathname: string; search: string; state: unknown; historyIndex?: number }
export type DetailOrigin = { path: string; index: number }

/** Keep a single list entry below its detail page, without preserving a chain
 * of unrelated tabs. Direct notification/deep-link entries have no list origin. */
export function pwaDetailOrigin(location: Pick<TabLocation, 'pathname' | 'search'>): DetailOrigin | undefined {
  if (!isAndroidStandalonePwa()) return undefined
  const index = window.history.state?.idx
  return Number.isSafeInteger(index) && index >= 0
    ? { path: location.pathname + location.search, index } : undefined
}

export function isPwaDetailDrilldown(currentPath: string, nextPath: string): boolean {
  const post = /^\/groups\/([1-9]\d*)\/posts\/([1-9]\d*)$/.exec(nextPath)
  if (post && currentPath === '/groups/' + post[1] + '/posts') return true
  const recruitment = /^\/groups\/([1-9]\d*)\/recruitments\/([1-9]\d*)$/.exec(nextPath)
  if (recruitment && (currentPath === '/groups/' + recruitment[1] ||
    currentPath === '/groups/' + recruitment[1] + '/posts')) return true
  // A detail -> edit transition is another meaningful layer for hardware Back.
  const edit = /^\/groups\/([1-9]\d*)\/(posts|recruitments)\/([1-9]\d*)\/edit$/.exec(nextPath)
  return !!edit && currentPath === '/groups/' + edit[1] + '/' + edit[2] + '/' + edit[3]
}

export function canPopPwaDetail(current: TabLocation, target: string): boolean {
  if (!isAndroidStandalonePwa()) return false
  const origin = (current.state as {partySyncPwaDetailOrigin?: DetailOrigin} | null)?.partySyncPwaDetailOrigin
  const index = current.historyIndex ?? window.history.state?.idx
  return !!origin && origin.path === target && Number.isSafeInteger(index)
    && index === origin.index + 1
}
/** A locally recorded, adjacent entry is required before any programmatic POP. */
export function pwaAdjacentOrigin(current: TabLocation): string | undefined {
  const origin = (current.state as {partySyncPwaDetailOrigin?: DetailOrigin} | null)?.partySyncPwaDetailOrigin
  if (origin && typeof origin.path === 'string' && origin.path.startsWith('/') &&
      !origin.path.startsWith('//') && !origin.path.includes('\\') &&
      canPopPwaDetail(current, origin.path)) return origin.path
}
/** Prefer the real adjacent parent including its filter/date query. */
export function pwaReturnPath(current: TabLocation, fallback: string): string {
  const parent = pwaAdjacentOrigin(current)
  return parent && parent.split('?')[0] === fallback.split('?')[0] ? parent : fallback
}
type TabAnchor = { version: 2; groupId: number; path: string; tabHistoryIndex: number }
type TabState = { partySyncPwaTabAnchor: TabAnchor }

export type TabAction = { replace: boolean; state?: TabState; back: boolean }
const mainPaths = (groupId: number) => {
  const root = '/groups/' + groupId
  return [root, root + '/schedule/weekly', root + '/posts', root + '/lounge', root + '/manage']
}

/** Keep one anchor entry and one replaceable tab entry; do not push a fake home entry.
 * The location.state marker alone cannot prove adjacency: detail -> list can PUSH
 * a new entry while copying state. Compare React Router's browser-history idx.
 * If the index is unavailable or stale, prefer a regular navigation over a wrong POP.
 */
export function planAndroidPwaTab(
  groupId: number, current: TabLocation, target: string, enabled = isAndroidStandalonePwa(),
): TabAction {
  if (!enabled) return { replace: false, back: false }
  const tabs = mainPaths(groupId)
  if (!tabs.includes(target)) return { replace: false, back: false }
  // Leaving a detail page for an unrelated tab must discard that detail entry.
  // Preserve its actual parent list below the newly selected tab.
  if (!tabs.includes(current.pathname)) {
    const origin = (current.state as {partySyncPwaDetailOrigin?: DetailOrigin} | null)?.partySyncPwaDetailOrigin
    const raw = current.historyIndex ?? (typeof window === 'undefined' ? undefined : window.history.state?.idx)
    const parentPath = typeof origin?.path === 'string' ? origin.path.split('?')[0] : undefined
    if (origin && parentPath && tabs.includes(parentPath) &&
        Number.isSafeInteger(raw) && raw === origin.index + 1 &&
        (isPwaDetailDrilldown(parentPath, current.pathname) ||
          (parentPath === '/groups/' + groupId + '/manage' &&
            ['members', 'invite', 'settings', 'help'].some(segment => current.pathname === '/groups/' + groupId + '/' + segment)) ||
          (parentPath === '/groups/' + groupId + '/posts' &&
            ['categories', 'posts/new', 'posts/polls/new'].some(segment => current.pathname === '/groups/' + groupId + '/' + segment)) ||
          (parentPath === '/groups/' + groupId && current.pathname === parentPath + '/recruitments/new'))) {
      // The board tab returns to the filtered list rather than opening a duplicate.
      if (target === parentPath)
        return { replace: false, back: true }
      // Replace the detail only. Preserve its actual parent, and avoid a
      // second navigation racing an asynchronous browser POP.
      return { replace: true, back: false, state: {
        partySyncPwaTabAnchor: { version: 2, groupId, path: origin.path, tabHistoryIndex: raw as number },
      } }
    }
    return { replace: false, back: false }
  }
  const rawIndex = current.historyIndex ?? (typeof window === 'undefined' ? undefined : window.history.state?.idx)
  const historyIndex = Number.isSafeInteger(rawIndex) && rawIndex >= 0 ? rawIndex as number : null
  const candidate = (current.state as {partySyncPwaTabAnchor?: unknown} | null)?.partySyncPwaTabAnchor
  const anchor = candidate && typeof candidate === 'object' ? candidate as TabAnchor : null
  const valid = anchor?.version === 2 && anchor.groupId === groupId
    && typeof anchor.path === 'string' && tabs.includes(anchor.path.split('?')[0])
    && historyIndex !== null && anchor.tabHistoryIndex === historyIndex
  if (current.pathname === target) {
    // Re-selecting an active tab may clear its query but must not create a history entry.
    return { replace: true, state: valid ? { partySyncPwaTabAnchor: anchor! } : undefined, back: false }
  }
  if (valid) {
    if (anchor!.path.split('?')[0] === target) return { replace: false, back: true }
    return { replace: true, state: { partySyncPwaTabAnchor: anchor! }, back: false }
  }
  if (historyIndex === null) return { replace: false, back: false }
  return { replace: false, state: {
    partySyncPwaTabAnchor: { version: 2, groupId, path: current.pathname + current.search,
      tabHistoryIndex: historyIndex + 1 },
  }, back: false }
}
