import { useEffect } from 'react'
import { useBlocker } from 'react-router-dom'
import { useUpdateSafety } from '../features/pwa/updateSafety'
export function useUnsaved(dirty: boolean, message = '저장하지 않은 변경 사항이 있습니다. 나가시겠어요?') {
  useUpdateSafety(dirty)
  // Do not block state-only history.replace used to clear one-time secrets.
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search)
  )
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
  useEffect(() => {
    if (blocker.state === 'blocked') {
      if (window.confirm(message)) blocker.proceed()
      else blocker.reset()
    }
  }, [blocker, message])
}
