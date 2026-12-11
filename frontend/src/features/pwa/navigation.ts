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
  if (!tabs.includes(target) || !tabs.includes(current.pathname))
    return { replace: false, back: false }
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
