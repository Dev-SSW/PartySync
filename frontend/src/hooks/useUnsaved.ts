import { useEffect, useRef, useState } from 'react'
import { useBlocker, useLocation, useNavigate } from 'react-router-dom'
import { isAndroidStandalonePwa, nativePartyPath, planPartyHistory, readPartyHistory, stampPartyHistory, type PartyHistoryStep } from '../features/pwa/navigation'
import { useUpdateSafety } from '../features/pwa/updateSafety'

const drafts = new Map<symbol, string>()
export const hasPendingUnsavedDrafts = () => drafts.size > 0
const defaultMessage = '저장하지 않은 변경 사항이 있습니다. 나가시겠어요?'

function pendingMessage(): string | null {
  const messages = Array.from(drafts.values())
  if (messages.length > 1)
    return '여러 화면에 저장하지 않은 내용이 있습니다. 이동하면 작성 중인 내용이 사라질 수 있습니다. 나가시겠어요?'
  return messages[0] ?? null
}

/**
 * Mount exactly once above the route outlet. React Router 7 supports only one
 * active blocker; separate forms/modals register their drafts in this shared map.
 */
export function UnsavedNavigationGuard() {
  const navigate = useNavigate(), location = useLocation()
  const planned=useRef<PartyHistoryStep[]|null>(null)
  const transaction=useRef<{remaining:PartyHistoryStep[];expected:PartyHistoryStep;timer?:number}|null>(null)
  function cancelTransaction(){
    if(transaction.current?.timer!==undefined)window.clearTimeout(transaction.current.timer)
    transaction.current=null
  }
  function execute(steps:PartyHistoryStep[]){
    const [step,...remaining]=steps
    if(!step){cancelTransaction();return}
    cancelTransaction()
    const active={remaining,expected:step,timer:undefined as number|undefined}
    transaction.current=active
    active.timer=window.setTimeout(()=>{if(transaction.current===active)cancelTransaction()},5000)
    if(step.action==='POP')navigate(step.delta!)
    else navigate(step.path,{replace:step.action==='REPLACE',state:step.state,preventScrollReset:true})
  }
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => {
    const current=currentLocation.pathname+currentLocation.search+currentLocation.hash
    const next=nextLocation.pathname+nextLocation.search+nextLocation.hash
    const active=transaction.current
    if(active && active.expected.path===next && active.expected.action===historyAction)return false
    if(active)cancelTransaction()
    planned.current=null
    if(current===next)return false
    // Native history only: memory-router tests and ordinary browsers keep their
    // existing behavior. The browser idx and recorded chain are both required.
    if(isAndroidStandalonePwa()&&historyAction!=='POP'&&nativePartyPath()===current){
      const index=window.history.state?.idx
      const history=readPartyHistory(current,index,window.history.state?.partySyncHierarchy)
      const steps=planPartyHistory(history,index,next,nextLocation.state)
      if(steps?.length){planned.current=steps;return true}
    }
    if(drafts.size>0)return true
    return isAndroidStandalonePwa() && historyAction==='PUSH' &&
      currentLocation.pathname.startsWith('/legal/') &&
      nextLocation.pathname.startsWith('/legal/') &&
      currentLocation.pathname!==nextLocation.pathname
  })
  // BrowserRouter navigate(delta) completes asynchronously. Only a committed
  // matching location/index may advance the transaction.
  useEffect(()=>{
    const active=transaction.current
    if(!active)return
    const expected=active.expected
    if(location.pathname+location.search+location.hash!==expected.path||
      window.history.state?.idx!==expected.index){cancelTransaction();return}
    if(expected.action!=='POP')stampPartyHistory(expected)
    execute(active.remaining)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[location.key])
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    const steps=planned.current;planned.current=null
    const message = pendingMessage()
    if (message && !window.confirm(message)) { blocker.reset(); return }
    if(steps?.length){
      blocker.reset()
      execute(steps)
      return
    }
    if(message){blocker.proceed();return}
    const next = blocker.location
    blocker.reset()
    navigate(next.pathname + next.search + next.hash, { replace: true, state: next.state })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocker, navigate])
  useEffect(()=>()=>cancelTransaction(),[])
  return null
}

export function useUnsaved(dirty: boolean, message = defaultMessage) {
  const [key] = useState(() => Symbol('unsaved-draft'))
  useUpdateSafety(dirty)
  useEffect(() => {
    if (dirty) drafts.set(key, message)
    else drafts.delete(key)
    return () => { drafts.delete(key) }
  }, [dirty, key, message])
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
}
