import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

type Watcher = EventTarget & {destroy():void}
type Entry = {element:HTMLElement; close:()=>void; historyManaged:boolean}
const entries:Entry[]=[]
let watcher:Watcher|null=null
const android=()=>typeof navigator!=='undefined'&&/Android/i.test(navigator.userAgent)
const constructor=()=> (window as unknown as {CloseWatcher?:new()=>Watcher}).CloseWatcher
const top=()=>entries.at(-1)

/** Only one native watcher for the top local overlay. React siblings/portals
 * share the stack. URL-backed overlays already have a router POP entry. */
function syncWatcher(){
  const entry=top(), Ctor=constructor()
  if(!entry || entry.historyManaged || !android() || !Ctor){
    watcher?.destroy();watcher=null;return
  }
  if(watcher)return
  try{
    const next=new Ctor()
    watcher=next
    next.addEventListener('close',()=>{
      if(watcher!==next)return
      watcher=null
      // The watcher is one-shot. Re-arm if the close was refused (busy/draft)
      // or another local overlay is still open.
      try{const current=top();if(current&&!current.historyManaged)current.close()}
      finally{queueMicrotask(syncWatcher)}
    },{once:true})
  }catch{watcher=null}
}
/** Fallback for browsers lacking CloseWatcher, when a real backward POP exists.
 * At history root there is no POP to intercept; the OS/browser owns that action. */
export function hasLocalOverlayWithoutWatcher(){
  const entry=top()
  return android()&&!!entry&&!entry.historyManaged&&!watcher
}
export function closeTopLocalOverlay(){
  const entry=top()
  if(entry&&!entry.historyManaged)entry.close()
}
export function useOverlayBack(ref:RefObject<HTMLElement|null>,onClose:()=>void,historyManaged=false){
  const close=useRef(onClose)
  useLayoutEffect(()=>{close.current=onClose},[onClose])
  useEffect(()=>{
    if(!android()||!ref.current)return
    const entry={element:ref.current,close:()=>close.current(),historyManaged}
    // A nested element may mount before its parent effect; keep the child
    // above the containing element instead of relying solely on effect order.
    const nested=entries.findIndex(other=>entry.element.contains(other.element))
    if(nested>=0)entries.splice(nested,0,entry)
    else entries.push(entry)
    syncWatcher()
    return ()=>{
      const index=entries.indexOf(entry)
      if(index>=0)entries.splice(index,1)
      syncWatcher()
    }
  },[ref,historyManaged])
}
