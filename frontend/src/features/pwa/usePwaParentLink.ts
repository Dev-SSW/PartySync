import { useLocation, useNavigate } from 'react-router-dom'
import type { MouseEvent } from 'react'
import { canPopPwaDetail, isAndroidStandalonePwa, pwaAdjacentOrigin, pwaReturnPath } from './navigation'

/** Return to a recorded adjacent parent; direct entries use a canonical fallback. */
export function usePwaParentLink(fallback: string, actualOrigin = false) {
  const location = useLocation(), navigate = useNavigate()
  const to = actualOrigin ? pwaAdjacentOrigin(location) ?? fallback : pwaReturnPath(location, fallback)
  const pop = canPopPwaDetail(location, to)
  return {
    to, replace: isAndroidStandalonePwa() && !pop,
    onClick: (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (pop) { event.preventDefault(); navigate(-1) }
    },
  }
}
