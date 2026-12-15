import { useEffect, useState } from 'react'
import { useBlocker, useNavigate } from 'react-router-dom'
import { isAndroidStandalonePwa } from '../features/pwa/navigation'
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
    // Preserve real parent entries for normal links, deep links and overlays.
    // Only sibling legal documents reuse their entry; bottom tabs manage
    // their own explicit history policy in PartyLayout.
    return isAndroidStandalonePwa() && historyAction === 'PUSH' &&
      currentLocation.pathname.startsWith('/legal/') &&
      nextLocation.pathname.startsWith('/legal/') &&
      currentLocation.pathname !== nextLocation.pathname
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
