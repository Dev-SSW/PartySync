import { useEffect, useState } from 'react'
import { Layers } from 'lucide-react'
import { readPushDisplayMode, savePushDisplayMode, type PushDisplayMode } from './pushDisplayMode'

const options: { value: PushDisplayMode; title: string; description: string }[] = [
  {value:'balanced',title:'중요 알림 우선 (기본)',description:'즉석 모집·새 모임 투표·모임 일정 변경·시작·확정·성사·취소/중단은 개별, 나머지는 통합'},
  {value:'individual',title:'개별 알림',description:'모든 알림을 각각 표시'},
  {value:'summary',title:'통합 알림',description:'모든 알림을 하나의 요약 카드로 표시'},
]
export function PushDisplaySettings() {
  const supported = typeof caches !== 'undefined'
  const [mode,setMode] = useState<PushDisplayMode>('balanced')
  const [busy,setBusy] = useState(supported)
  const [error,setError] = useState(false)
  useEffect(()=>{
    if(!supported) return
    let live=true
    readPushDisplayMode().then(value=>{if(live)setMode(value)},()=>{if(live)setError(true)})
      .finally(()=>{if(live)setBusy(false)})
    return ()=>{live=false}
  },[supported])
  async function change(value: PushDisplayMode) {
    setBusy(true);setError(false)
    try {await savePushDisplayMode(value);setMode(value)}
    catch {setError(true)}
    finally {setBusy(false)}
  }
  return <section className="card push-display-settings" aria-label="푸시 알림 표시 방식">
    <h2><Layers size={21}/>푸시 알림 표시 방식</h2>
    <p className="muted small-text">이 기기의 모든 파티에 적용됩니다.</p>
    <fieldset className="push-display-options" aria-label="표시 방식" disabled={!supported||busy}>
      {options.map(option=><label key={option.value} className={'push-display-option'+(mode===option.value?' selected':'')}>
        <input type="radio" name="push-display-mode" value={option.value} checked={mode===option.value}
          onChange={()=>void change(option.value)}/>
        <span><strong>{option.title}</strong><small>{option.description}</small></span>
      </label>)}
    </fieldset>
    {error&&<p className="feedback error" role="alert">표시 설정을 읽거나 저장하지 못했어요. 다시 시도해 주세요.</p>}
    {!supported&&<p className="muted small-text">이 브라우저에서는 표시 방식을 변경할 수 없어요.</p>}
    <p className="muted push-display-note">새로 수신하는 푸시부터 적용됩니다. 알림함 기록과 파티별 수신 설정은 유지됩니다.</p>
  </section>
}
