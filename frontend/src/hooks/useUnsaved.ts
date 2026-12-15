import { useEffect, useState } from 'react'
import { useBlocker, useNavigate } from 'react-router-dom'
import { isAndroidStandalonePwa, isPwaDetailDrilldown } from '../features/pwa/navigation'
import { useUpdateSafety } from '../features/pwa/updateSafety'

const drafts = new Map<symbol, string>()
export const hasPendingUnsavedDrafts = () => drafts.size > 0
const defaultMessage = '저장하지 않은 변경 사항이 있습니다. 나가시겠어요?'

function pendingMessage(): string | null {
  const messages = Array.from(drafts.values())
  if (messages.length > 1)
    return '여러 화면에 저장하지 않은 내용이 있습니다. 이동하면 작성 중인 내용이 사라질 수 있습니다. 나가시겠어요?'
  return messages[0] ?? null
}

/**
 * Mount exactly once above the route outlet. React Router 7 supports only one
 * active blocker; separate forms/modals register their drafts in this shared map.
 */
export function UnsavedNavigationGuard() {
  const navigate = useNavigate()
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    const changed = currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search
    if (!changed) return false
    if (drafts.size > 0) return true
    // A list -> detail or detail -> edit entry must survive hardware Back.
    // All other ordinary tab visits remain compressed to avoid a long exit chain.
    // This is lower priority than unsaved drafts and higher than tab compaction.
    if (isAndroidStandalonePwa() && historyAction === 'PUSH' &&
        isPwaDetailDrilldown(currentLocation.pathname, nextLocation.pathname)) return false
    // Once Android's installed PWA has a home entry, replace subsequent
    // unrelated visits instead of accumulating a chain of tab routes.
    // Real browser history and iOS navigation must remain untouched.
    if (!isAndroidStandalonePwa() || historyAction !== 'PUSH') return false
    // Opening a standalone policy document from another screen must preserve
    // that screen as the hardware Back destination (including login/registration).
    // Switching among policy documents continues to reuse the document entry.
    const isPolicyDocument = (path: string) => path.startsWith('/legal/')
    if (isPolicyDocument(nextLocation.pathname) && !isPolicyDocument(currentLocation.pathname))
      return false
    const index = window.history.state?.idx
    if (!Number.isSafeInteger(index) || index < 1) return false
    // A calendar meeting modal is intentionally URL-backed. The hardware
    // Back button must still close it without leaving the calendar.
    if (currentLocation.pathname === nextLocation.pathname) {
      const currentSearch = new URLSearchParams(currentLocation.search)
      const nextSearch = new URLSearchParams(nextLocation.search)
      // Chat and meeting dialogs intentionally PUSH their own URL history entry
      // so that the hardware Back button dismisses the open overlay first.
      for (const modalKey of ['meetingDate', 'chat', 'policy']) {
        if (currentSearch.has(modalKey) !== nextSearch.has(modalKey)) return false
      }
    }
    return true
  })
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    const message = pendingMessage()
    if (message) {
      if (window.confirm(message)) blocker.proceed()
      else blocker.reset()
      return
    }
    const next = blocker.location
    blocker.reset()
    navigate(next.pathname + next.search + next.hash, { replace: true, state: next.state })
  }, [blocker, navigate])
  return null
}

export function useUnsaved(dirty: boolean, message = defaultMessage) {
  const [key] = useState(() => Symbol('unsaved-draft'))
  useUpdateSafety(dirty)
  useEffect(() => {
    if (dirty) drafts.set(key, message)
    else drafts.delete(key)
    return () => { drafts.delete(key) }
  }, [dirty, key, message])
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])
}
