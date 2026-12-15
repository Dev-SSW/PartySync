import { useOverlayBack } from '../features/pwa/overlayBack'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'

export function ConfirmationDialog({ title, busy = false, onClose, children }: {
  title: string; busy?: boolean; onClose: () => void; children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null), id = useId(), state = useRef({ busy, onClose })
  useOverlayBack(ref,()=>{if(!busy)onClose()})
  useEffect(() => { state.current = { busy, onClose } }, [busy, onClose])
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null, node = ref.current!
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    node.querySelector<HTMLElement>('button')?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if(!state.current.busy)state.current.onClose(); return }
      if (event.key !== 'Tab') return
      // Include actionable links as well as buttons/fields in the modal's focus loop.
      const items = [...node.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])')]
        .filter(item => item.getAttribute('aria-hidden') !== 'true' && !item.closest('[inert]'))
      if (!items.length) { event.preventDefault(); node.focus(); return }
      if (event.shiftKey && document.activeElement === items[0]) { event.preventDefault(); items.at(-1)?.focus() }
      else if (!event.shiftKey && document.activeElement === items.at(-1)) { event.preventDefault(); items[0].focus() }
    }
    node.addEventListener('keydown', keydown)
    return () => { document.body.style.overflow = overflow; node.removeEventListener('keydown', keydown); if (previous?.isConnected) previous.focus() }
  }, [])
  return createPortal(<div className="confirmation-backdrop" onMouseDown={event => { if (event.target === event.currentTarget && !busy) onClose() }}>
    <div className="confirmation-dialog" ref={ref} role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1}>
      <div className="panel-heading"><h2 id={id}>{title}</h2><button className="icon-button" type="button" aria-label={title + ' 닫기'} disabled={busy} onClick={onClose}><X size={20} /></button></div>
      {children}
    </div>
  </div>, document.body)
}
