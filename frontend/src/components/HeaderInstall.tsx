import { useState, useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'
import { installPrompt } from '../features/pwa/installPrompt'
import { InstallGuide } from './InstallGuide'
import { InstallHint } from './InstallHint'
import { Modal } from './Modal'

export function HeaderInstall() {
  const { installed } = useSyncExternalStore(installPrompt.subscribe, installPrompt.getSnapshot)
  const [open, setOpen] = useState(false)
  if (installed || window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone || window.isSecureContext === false) return null
  return <>
    <button type="button" className="button small header-install" aria-label="앱 설치" title="앱 설치" onClick={() => setOpen(true)}><Download size={16}/><span>앱 설치</span></button>
    {open && <Modal title="PartySync 앱 설치 안내" className="install-modal" onClose={() => setOpen(false)}>
      {/KAKAOTALK/i.test(navigator.userAgent) ? <InstallHint/> : <InstallGuide/>}
      <div className="actions"><button type="button" className="button" onClick={() => setOpen(false)}>닫기</button></div>
    </Modal>}
  </>
}
