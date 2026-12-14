import { useId, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { CheckCircle2, Download, ExternalLink, Info, Monitor, MoreVertical, Share2, Smartphone } from 'lucide-react'
import { installPrompt } from '../features/pwa/installPrompt'
import './installGuide.css'

export type InstallPlatform = 'desktop' | 'android' | 'ios'

export function detectInstallPlatform(): InstallPlatform {
  const ua = navigator.userAgent
  const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  if (ios) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  return 'desktop'
}

const icon = '/icons/icon-192.png?v=approved-20261204'
const platforms: InstallPlatform[] = ['desktop', 'android', 'ios']

function InstallStep({ number, description, children }: { number: number; description: string; children: ReactNode }) {
  return <li className="install-step"><div className="install-step-heading"><span className="install-step-number">{number}</span><strong>{description}</strong></div><div className="install-step-preview" aria-hidden="true">{children}</div></li>
}

/** 사용자가 설치 흐름을 선택할 때만 브라우저 설치 API를 호출합니다. */
export function InstallGuide() {
  const { prompt, installed } = useSyncExternalStore(installPrompt.subscribe, installPrompt.getSnapshot)
  const [platform, setPlatform] = useState<InstallPlatform>(detectInstallPlatform)
  const [pending, setPending] = useState(false)
  const [feedback, setFeedback] = useState('')
  const panelId = useId()
  function selectPlatform(next: InstallPlatform) {
    setPlatform(next)
    setFeedback('')
  }
  function onTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = platforms.indexOf(platform)
    let next: number
    if (event.key === 'ArrowRight') next = (current + 1) % platforms.length
    else if (event.key === 'ArrowLeft') next = (current + platforms.length - 1) % platforms.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = platforms.length - 1
    else return
    event.preventDefault()
    selectPlatform(platforms[next])
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone

  async function install() {
    if (pending) return
    setFeedback('')
    if (!prompt) {
      setFeedback('이 브라우저에서는 직접 설치창을 열 수 없습니다. 아래 수동 설치 방법을 따라 해 주세요.')
      return
    }
    setPending(true)
    try {
      await prompt.prompt()
      const result = await prompt.userChoice
      if (result.outcome !== 'accepted') setFeedback('설치가 완료되지 않았습니다. 아래 수동 설치 방법도 이용할 수 있습니다.')
    } catch {
      setFeedback('설치창을 열지 못했습니다. 아래 수동 설치 방법을 이용해 주세요.')
    } finally {
      installPrompt.consume(prompt)
      setPending(false)
    }
  }

  if (installed || standalone) return <div className="install-guide-complete"><CheckCircle2 size={20} />이미 설치된 앱입니다. PartySync 아이콘으로 실행해 주세요.</div>

  return <div className="install-guide-content">
    <div className="install-guide-intro">
      <img src={icon} alt="PartySync 앱 아이콘" width={67} height={67} />
      <p>홈 화면에서 빠르게 접속하고,<br />파티 일정과 새 소식을 확인하세요.<br />설치 후 알림은 앱에서 별도로 허용해야 합니다.</p>
    </div>
    <div className="install-device-tabs" role="tablist" aria-label="앱 설치 기기 선택" onKeyDown={onTabKeyDown}>
      <button type="button" role="tab" id={panelId + '-desktop'} aria-controls={panelId} tabIndex={platform === 'desktop' ? 0 : -1} aria-selected={platform === 'desktop'} className={platform === 'desktop' ? 'active' : ''} onClick={() => selectPlatform('desktop')}><Monitor size={16} />PC</button>
      <button type="button" role="tab" id={panelId + '-android'} aria-controls={panelId} tabIndex={platform === 'android' ? 0 : -1} aria-selected={platform === 'android'} aria-label="갤럭시·Android" className={platform === 'android' ? 'active' : ''} onClick={() => selectPlatform('android')}><Smartphone size={16} />Android</button>
      <button type="button" role="tab" id={panelId + '-ios'} aria-controls={panelId} tabIndex={platform === 'ios' ? 0 : -1} aria-selected={platform === 'ios'} aria-label="iPhone·iPad" className={platform === 'ios' ? 'active' : ''} onClick={() => selectPlatform('ios')}><Share2 size={16} />iOS</button>
    </div>
    <div id={panelId} role="tabpanel" aria-labelledby={panelId + '-' + platform} className="install-device-content">
      {platform !== 'ios' ? <>
        <button type="button" className="button primary install-main-button" disabled={pending} onClick={() => void install()}><Download size={19} />{pending ? '설치창 여는 중…' : '앱 설치하기'}</button>
        <p className="muted small-text install-direct-note">지원되는 브라우저에서는 버튼을 누르면 설치 확인창이 열립니다.</p>
        {feedback && <p className="feedback" role="status">{feedback}</p>}
        <h3 className="install-help-title">설치창이 열리지 않나요? 아래 방법을 따라 해보세요.</h3>
      </> : <p className="install-safari-note"><strong>Safari에서 홈 화면에 추가해 주세요.</strong><span>iPhone에서는 웹사이트가 설치 확인창을 직접 열 수 없습니다.</span></p>}
      <ol className="install-steps">
        {platform === 'desktop' ? <>
          <InstallStep number={1} description="Chrome·Edge 주소창의 설치 아이콘을 누르세요.">
            <div className="install-mini-browser"><span className="install-browser-url">PartySync · 웹사이트</span><span className="install-highlight"><Download size={19}/></span></div>
          </InstallStep>
          <InstallStep number={2} description="브라우저의 설치 확인창에서 ‘설치’를 선택하세요.">
            <div className="install-mini-dialog"><strong>앱 설치</strong><div className="install-mini-dialog-app"><img src={icon} width={27} height={27} alt=""/><span>PartySync</span></div><div className="install-mini-dialog-actions"><span>취소</span><b>설치</b></div></div>
          </InstallStep>
          <InstallStep number={3} description="설치된 PartySync 아이콘으로 실행하세요.">
            <div className="install-mini-app"><img src={icon} alt="" width={48} height={48}/><span>PartySync</span></div>
          </InstallStep>
        </> : platform === 'android' ? <>
          <InstallStep number={1} description="Chrome 오른쪽 위의 메뉴(⋮)를 누르세요.">
            <div className="install-mini-browser"><span className="install-browser-url">PartySync · Chrome</span><span className="install-highlight"><MoreVertical size={19}/></span></div>
          </InstallStep>
          <InstallStep number={2} description="‘앱 설치’ 또는 ‘홈 화면에 추가’를 선택하세요.">
            <div className="install-mini-menu"><span><Download size={17}/>앱 설치 · 홈 화면에 추가</span></div>
          </InstallStep>
          <InstallStep number={3} description="확인을 누른 뒤 홈 화면에서 PartySync를 실행하세요.">
            <div className="install-mini-app"><img src={icon} alt="" width={48} height={48}/><span>PartySync</span></div>
          </InstallStep>
        </> : <>
          <InstallStep number={1} description="iPhone에서 PartySync를 Safari로 여세요.">
            <div className="install-mini-browser"><span className="install-browser-url">Safari · PartySync</span><ExternalLink size={18}/></div>
          </InstallStep>
          <InstallStep number={2} description="Safari의 공유 메뉴를 열고 ‘홈 화면에 추가’를 선택하세요.">
            <div className="install-mini-menu"><span><Share2 size={17}/>공유 → 홈 화면에 추가</span></div>
          </InstallStep>
          <InstallStep number={3} description="‘추가’를 눌러 완료하고 PartySync 아이콘으로 실행하세요.">
            <div className="install-mini-app"><img src={icon} alt="" width={48} height={48}/><span>PartySync</span></div>
          </InstallStep>
        </>}
      </ol>
      <p className="install-footer-note"><Info size={16}/><span>기기와 브라우저 버전에 따라 메뉴 이름이나 위치가 다를 수 있습니다. 설치 후에는 PartySync 앱에서 알림을 허용해 주세요.</span></p>
    </div>
  </div>
}
