import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useBlocker, useLocation, useNavigate } from 'react-router-dom'
import { isAndroidStandalonePwa, nativePartyPath, planPartyHistory, readPartyHistory, stampPartyHistory, type PartyHistory, type PartyHistoryStep } from '../features/pwa/navigation'
import { useUpdateSafety } from '../features/pwa/updateSafety'
import { closeTopLocalOverlay, hasLocalOverlayWithoutWatcher } from '../features/pwa/overlayBack'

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
  const overlayBack=useRef(false)
  const committedIndex=useRef<number|null>(null)
  // Track the first observed app entry. This lets entry from account/home and
  // switching out of global utility pages reuse the app root rather than
  // leaving another party or a global menu underneath the new calendar.
  const appBase=useRef<{index:number;path:string}|null>(null)
  const committedHierarchy=useRef<PartyHistory|null>(null)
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
    overlayBack.current=false
    if(isAndroidStandalonePwa()&&historyAction==='POP'&&nativePartyPath()===next&&
      committedIndex.current!==null&&Number.isSafeInteger(window.history.state?.idx)&&
      window.history.state.idx<committedIndex.current&&hasLocalOverlayWithoutWatcher()){
      overlayBack.current=true;return true
    }
    // Native history only: memory-router tests and ordinary browsers keep their
    // existing behavior. Avoid same-URL REPLACE dropping our metadata.
    if(isAndroidStandalonePwa()&&historyAction!=='POP'&&nativePartyPath()===current){
      const index=window.history.state?.idx
      const history=readPartyHistory(current,index,window.history.state?.partySyncHierarchy)
      if(current===next && history){
        if(historyAction==='REPLACE'){
          // Recovery screens explicitly clear sensitive state on the same URL.
          planned.current=planPartyHistory(history,index,next,nextLocation.state)
        }else planned.current=[]
        return true
      }
      if(current!==next){
        const base=appBase.current
        const rewind=!history && base && Number.isSafeInteger(index) && index>base.index
        const steps=planPartyHistory(history,rewind?base.index:index,next,nextLocation.state)
        if(steps){
          planned.current=rewind?[{action:'POP',path:base.path,index:base.index,paths:[],delta:base.index-index},...steps]:steps
          return true
        }
      }
    }
    if(current===next)return false
    if(drafts.size>0)return true
    return isAndroidStandalonePwa() && historyAction==='PUSH' &&
      currentLocation.pathname.startsWith('/legal/') &&
      nextLocation.pathname.startsWith('/legal/') &&
      currentLocation.pathname!==nextLocation.pathname
  })
  // BrowserRouter navigate(delta) completes asynchronously. Only a committed
  // matching location/index may advance the transaction.
  useLayoutEffect(()=>{
    const path=location.pathname+location.search+location.hash
    const index=window.history.state?.idx
    const active=transaction.current
    if(active){
      const expected=active.expected
      if(path!==expected.path||index!==expected.index){cancelTransaction();return}
      if(expected.action!=='POP')stampPartyHistory(expected)
    }
    if(isAndroidStandalonePwa()&&nativePartyPath()===path&&Number.isSafeInteger(index)&&index>=0){
      let history=readPartyHistory(path,index,window.history.state?.partySyncHierarchy)
      // A mount-time state-only replacement can precede React Router's blocker
      // registration (e.g. recovery-code scrubbing). Restore only our verified
      // URL/index metadata, never the previous router user state or secrets.
      if(!history){
        const previous=readPartyHistory(path,index,committedHierarchy.current)
        if(previous){
          stampPartyHistory({action:'REPLACE',path,index,paths:previous.paths})
          history=previous
        }
      }
      committedHierarchy.current=history
      committedIndex.current=index
      if(!appBase.current)appBase.current=history?{index:history.baseIndex,path:history.paths[0]}:{index,path}
      else if(index<=appBase.current.index)appBase.current={index,path}
    }
    if(active)execute(active.remaining)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[location.key])
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if(overlayBack.current){
      overlayBack.current=false;blocker.reset();closeTopLocalOverlay();return
    }
    const steps=planned.current;planned.current=null
    if(steps && steps.length===0){blocker.reset();return}
    const sameAddress=blocker.location.pathname===location.pathname &&
      blocker.location.search===location.search && blocker.location.hash===location.hash
    const message = sameAddress ? null : pendingMessage()
    if (message && !window.confirm(message)) { blocker.reset(); return }
    if(steps){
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
