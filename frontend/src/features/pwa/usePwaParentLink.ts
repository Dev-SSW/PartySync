import { useLocation, useNavigate } from 'react-router-dom'
import type { MouseEvent } from 'react'
import { canPopPwaDetail, isAndroidStandalonePwa, pwaAdjacentOrigin, pwaReturnPath } from './navigation'

/** Return to a recorded adjacent parent; direct entries use a canonical fallback. */
function usePwaParent(fallback: string, actualOrigin: boolean) {
  const location = useLocation(), navigate = useNavigate()
  const to = actualOrigin ? pwaAdjacentOrigin(location) ?? fallback : pwaReturnPath(location, fallback)
  const pop = canPopPwaDetail(location, to)
  const replace = isAndroidStandalonePwa() && !pop
  return {to, pop, replace, navigate}
}

export function usePwaParentAction(fallback: string, actualOrigin = false) {
  const {to, pop, replace, navigate} = usePwaParent(fallback, actualOrigin)
  return () => pop ? navigate(-1) : navigate(to, {replace})
}

export function usePwaParentLink(fallback: string, actualOrigin = false) {
  const {to, pop, replace, navigate} = usePwaParent(fallback, actualOrigin)
  return {
    to, replace,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (pop) { event.preventDefault(); navigate(-1) }
    },
  }
}
