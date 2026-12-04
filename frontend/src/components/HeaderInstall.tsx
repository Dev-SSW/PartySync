import { useState, useSyncExternalStore } from 'react'
import { Download } from 'lucide-react'
import { installPrompt } from '../features/pwa/installPrompt'
import { InstallHint } from './InstallHint'
import { Modal } from './Modal'

export function HeaderInstall() {
  const { installed, prompt } = useSyncExternalStore(installPrompt.subscribe, installPrompt.getSnapshot)
  const [open, setOpen] = useState(false)
  const [manual, setManual] = useState(false)
  if (installed || window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone || window.isSecureContext === false) return null
  return <>
    <button type="button" className="button small header-install" onClick={() => setOpen(true)}><Download size={16} /><span>앱 설치</span></button>
    {open && <Modal title="PartySync 앱 설치 안내" onClose={() => setOpen(false)}>
      <div className="install-app-intro"><img src="/icons/icon-192.png?v=approved-20261204" width="72" height="72" alt="PartySync 앱 아이콘" /><p>함께할 시간을 더 쉽게.<br />파티 일정과 소식을 PartySync 앱에서 확인하세요.</p></div>
      <div className="install-methods">
        <p><strong>PC · Chrome / Edge</strong><br />아래 설치 버튼을 누르거나 주소창의 설치 아이콘 또는 브라우저 메뉴에서 앱 설치를 선택하세요.</p>
        <p><strong>Android</strong><br />Chrome 메뉴에서 앱 설치 또는 홈 화면에 추가를 선택하세요.</p>
        <p><strong>iPhone · iPad</strong><br />Safari 공유 → 홈 화면에 추가를 선택하세요.</p>
      </div>
      <InstallHint actionLabel="앱 설치하기" />
      {!prompt && !/KAKAOTALK/i.test(navigator.userAgent) && <button type="button" className="button primary" onClick={() => setManual(true)}>앱 설치하기</button>}
      {manual && <p role="status" className="muted">이 브라우저에서는 위의 수동 설치 방법을 이용해 주세요. 이미 설치했다면 PartySync 앱 아이콘으로 실행하세요.</p>}
      <div className="actions"><button type="button" className="button" onClick={() => setOpen(false)}>닫기</button></div>
    </Modal>}
  </>
}
