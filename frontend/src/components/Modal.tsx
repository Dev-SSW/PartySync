import { useOverlayBack } from '../features/pwa/overlayBack'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
const activeModals: HTMLElement[] = []
let previousBodyOverflow = ''

export function Modal({
  title,
  onClose,
  children,
  className = '',
  historyManaged = false,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  className?: string
  historyManaged?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useOverlayBack(ref,onClose,historyManaged)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])
  const titleId = useId()
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    const element = ref.current!
    if (!activeModals.length) {
      previousBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    activeModals.push(element)
    element.focus()
    const key = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const targetDialog = target?.closest('[role="dialog"]')
      if (activeModals.at(-1) !== element || targetDialog && targetDialog !== element) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeRef.current()
      }
      if (e.key !== 'Tab') return
      const items = Array.from(
        element.querySelectorAll<HTMLElement>(
          'button,a[href],input,select,textarea,[tabindex],summary,[contenteditable="true"]',
        ),
      ).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') &&
        !el.closest('[hidden],[inert],[aria-hidden="true"]') && el.closest('[role="dialog"]') === element &&
        el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible')
      const first = items[0],
        last = items.at(-1)
      if (!first) {
        e.preventDefault()
        element.focus()
        return
      }
      const outside = !element.contains(document.activeElement) || document.activeElement === element
      if (e.shiftKey && (document.activeElement === first || outside)) {
        e.preventDefault()
        last?.focus()
      } else if (
        !e.shiftKey &&
        (document.activeElement === last || outside)
      ) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('keydown', key)
      const wasTop = activeModals.at(-1) === element
      const index = activeModals.indexOf(element)
      if (index >= 0) activeModals.splice(index, 1)
      const top = activeModals.at(-1)
      if (!top) document.body.style.overflow = previousBodyOverflow
      if (wasTop) {
        if (previous?.isConnected && (!top || top.contains(previous))) previous.focus()
        else top?.focus()
      }
    }
  }, [])
  return (
    <div className="overlay">
      <div
        ref={ref}
        className={'modal ' + className}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="section-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="icon-button" aria-label="닫기" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
