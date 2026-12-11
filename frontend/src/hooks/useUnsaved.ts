import { useEffect, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import { useUpdateSafety } from '../features/pwa/updateSafety'

const drafts = new Map<symbol, string>()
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
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    drafts.size > 0 &&
    (currentLocation.pathname !== nextLocation.pathname ||
      currentLocation.search !== nextLocation.search),
  )
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    const message = pendingMessage()
    if (!message || window.confirm(message)) blocker.proceed()
    else blocker.reset()
  }, [blocker])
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
