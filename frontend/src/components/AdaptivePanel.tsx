import { useOverlayBack } from '../features/pwa/overlayBack'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useMobile } from '../hooks/useMobile'

/** 같은 내용과 포커스 규칙을 쓰는 PC 드롭다운 / 모바일 바텀시트. */
export function AdaptivePanel({ title, anchor, onClose, children, placement, historyManaged = false }: {
  title: string; anchor: HTMLElement | null; onClose: () => void; children: ReactNode; placement?: 'anchor' | 'right'; historyManaged?: boolean
}) {
  const mobile = useMobile(), id = useId(), panel = useRef<HTMLDivElement>(null)
  useOverlayBack(panel,onClose,historyManaged)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose }, [onClose])
  useEffect(() => {
    const previous = anchor || document.activeElement as HTMLElement | null
    const node = panel.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    node.querySelector<HTMLElement>('button:not(:disabled),a[href]')?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(); return }
      if (event.key !== 'Tab') return
      const selector = 'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]'
      const items = [...node.querySelectorAll<HTMLElement>(selector)].filter(item =>
        !item.closest('[hidden],[inert],[aria-hidden="true"]') &&
        getComputedStyle(item).display !== 'none' &&
        getComputedStyle(item).visibility !== 'hidden'
      )
      const first = items[0], last = items.at(-1)
      if (!first) { event.preventDefault(); node.focus(); return }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === node)) {
        event.preventDefault(); last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    node.addEventListener('keydown', keydown)
    return () => {
      node.removeEventListener('keydown', keydown)
      document.body.style.overflow = overflow
      if (previous?.isConnected) previous.focus()
    }
  }, [anchor])
  const rect = anchor?.getBoundingClientRect()
  const width = Math.min(440, window.innerWidth - 32)
  return createPortal(
    <div className="panel-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className={`adaptive-panel ${mobile ? 'bottom-sheet' : 'dropdown-panel'} ${placement === 'right' ? 'party-chat-drawer' : ''}`}
        ref={panel} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}
        style={mobile ? undefined : placement === 'right'
          ? { width, top: 90, right: 16, left: 'auto' }
          : { width, top: Math.min((rect?.bottom || 64) + 10, window.innerHeight - 220),
            left: Math.max(16, Math.min(rect?.left || 16, window.innerWidth - width - 16)) }}>
        {mobile && <span className="sheet-handle" aria-hidden="true" />}
        <div className="panel-heading"><h2 id={id}>{title}</h2><button type="button" className="icon-button" aria-label={`${title} 닫기`} onClick={onClose}><X size={20} /></button></div>
        {children}
      </div>
    </div>, document.body,
  )
}
