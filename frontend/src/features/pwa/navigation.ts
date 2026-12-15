/**
 * Android installed PWA only. Normal mobile browsers, desktop and iOS
 * continue to use their browser/native history behavior unchanged.
 */
export function isAndroidStandalonePwa(): boolean {
  return typeof window !== 'undefined'
    && /Android/i.test(navigator.userAgent)
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(display-mode: standalone)').matches
}

export type TabLocation = { pathname: string; search: string; state: unknown; historyIndex?: number }
export type DetailOrigin = { path: string; index: number }

/** Keep a single list entry below its detail page, without preserving a chain
 * of unrelated tabs. Direct notification/deep-link entries have no list origin. */
export function pwaDetailOrigin(location: Pick<TabLocation, 'pathname' | 'search'>): DetailOrigin | undefined {
  if (!isAndroidStandalonePwa()) return undefined
  const index = window.history.state?.idx
  return Number.isSafeInteger(index) && index >= 0
    ? { path: location.pathname + location.search, index } : undefined
}

export function isPwaDetailDrilldown(currentPath: string, nextPath: string): boolean {
  const post = /^\/groups\/([1-9]\d*)\/posts\/([1-9]\d*)$/.exec(nextPath)
  if (post && currentPath === '/groups/' + post[1] + '/posts') return true
  const recruitment = /^\/groups\/([1-9]\d*)\/recruitments\/([1-9]\d*)$/.exec(nextPath)
  if (recruitment && (currentPath === '/groups/' + recruitment[1] ||
    currentPath === '/groups/' + recruitment[1] + '/posts')) return true
  // A detail -> edit transition is another meaningful layer for hardware Back.
  const edit = /^\/groups\/([1-9]\d*)\/(posts|recruitments)\/([1-9]\d*)\/edit$/.exec(nextPath)
  return !!edit && currentPath === '/groups/' + edit[1] + '/' + edit[2] + '/' + edit[3]
}

export function canPopPwaDetail(current: TabLocation, target: string): boolean {
  if (!isAndroidStandalonePwa()) return false
  const origin = (current.state as {partySyncPwaDetailOrigin?: DetailOrigin} | null)?.partySyncPwaDetailOrigin
  const index = current.historyIndex ?? window.history.state?.idx
  return !!origin && origin.path === target && Number.isSafeInteger(index)
    && index === origin.index + 1
}
/** A locally recorded, adjacent entry is required before any programmatic POP. */
export function pwaAdjacentOrigin(current: TabLocation): string | undefined {
  const origin = (current.state as {partySyncPwaDetailOrigin?: DetailOrigin} | null)?.partySyncPwaDetailOrigin
  if (origin && typeof origin.path === 'string' && origin.path.startsWith('/') &&
      !origin.path.startsWith('//') && !origin.path.includes('\\') &&
      canPopPwaDetail(current, origin.path)) return origin.path
}
/** Prefer the real adjacent parent including its filter/date query. */
export function pwaReturnPath(current: TabLocation, fallback: string): string {
  const parent = pwaAdjacentOrigin(current)
  return parent && parent.split('?')[0] === fallback.split('?')[0] ? parent : fallback
}

/** Android party hierarchy. The calendar is the root; peer menu entries are
 * mutually exclusive. Search parameters survive only on retained ancestors. */
export type PartyHistory = {version:3; baseIndex:number; paths:string[]}
export type PartyHistoryStep = {action:'PUSH'|'REPLACE'|'POP'; path:string; index:number; paths:string[]; delta?:number; state?:unknown}
const pathOnly = (path:string) => path.split(/[?#]/)[0]
const groupRoot = (path:string) => /^\/groups\/([1-9]\d*)(?:\/|$)/.exec(pathOnly(path))?.[1]
const validIndex = (value:unknown):value is number => typeof value==='number' && Number.isSafeInteger(value) && value>=0
const localPath = (path:unknown):path is string => typeof path==='string' && path.startsWith('/') && !path.startsWith('//') && !path.includes('\\')
export function partyRouteChain(target:string, state:unknown, previous:string[]=[]):string[]|null {
  if(!localPath(target))return null
  const url=new URL(target,'https://partysync.invalid')
  const id=groupRoot(url.pathname)
  if(!id)return null
  const root='/groups/'+id
  const segment=url.pathname.slice(root.length)
  const known=previous.filter(path=>groupRoot(path)===id)
  const ancestor=(path:string)=>known.find(entry=>pathOnly(entry)===path && !new URL(entry,'https://partysync.invalid').searchParams.has('chat') && !new URL(entry,'https://partysync.invalid').searchParams.has('meetingDate')) ?? path
  const overlay=new URLSearchParams(url.search)
  const chat=overlay.get('chat')==='1'
  const requestedMeeting=overlay.get('meetingDate')
  const meeting=segment===''&&overlay.get('view')!=='recruitment'&&requestedMeeting&&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedMeeting)&&Number.isFinite(Date.parse(requestedMeeting))&&
    new Date(requestedMeeting).toISOString().slice(0,10)===requestedMeeting?requestedMeeting:null
  overlay.delete('chat'); overlay.delete('meetingDate')
  const underlying=url.pathname+(overlay.size?'?'+overlay.toString():'')+url.hash
  let chain:string[]
  if(segment==='')chain=[underlying]
  else if(['/posts','/lounge','/schedule/weekly','/manage','/notifications'].includes(segment))chain=[root,underlying]
  else if(['/members','/invite','/settings','/help'].includes(segment))chain=[root,root+'/manage',underlying]
  else if(segment==='/notification-settings')chain=[root,root+'/notifications',underlying]
  else if(segment==='/categories'||segment==='/posts/new'||segment==='/posts/polls/new')chain=[root,ancestor(root+'/posts'),underlying]
  else {
    const post=/^\/posts\/([1-9]\d*)(\/edit)?$/.exec(segment)
    const recruit=/^\/recruitments\/(new|[1-9]\d*)(\/edit)?$/.exec(segment)
    if(post){
      chain=[root,ancestor(root+'/posts')]
      if(post[2])chain.push(ancestor(root+'/posts/'+post[1]))
      chain.push(underlying)
    }else if(recruit){
      const fromBoard=(state as {fromBoard?:boolean}|null)?.fromBoard===true ||
        (known.some(p=>pathOnly(p)===root+'/posts') && known.some(p=>pathOnly(p)===root+'/recruitments/'+recruit[1]))
      chain=fromBoard?[root,ancestor(root+'/posts')]:[root+'?view=recruitment']
      if(recruit[2])chain.push(ancestor(root+'/recruitments/'+recruit[1]))
      chain.push(underlying)
    }else if(segment==='/report')chain=[root,underlying]
    else return null
  }
  if(meeting){overlay.set('meetingDate',meeting);chain.push(url.pathname+'?'+overlay.toString()+url.hash)}
  if(chat){overlay.set('chat','1');chain.push(url.pathname+'?'+overlay.toString()+url.hash)}
  // Preserve the requested leaf's exact query encoding/order (and hash).
  chain[chain.length-1]=target
  return chain
}

export function readPartyHistory(path:string,index:unknown,raw:unknown):PartyHistory|null {
  const value=raw as PartyHistory|null
  if(!value || value.version!==3 || !validIndex(index) || !validIndex(value.baseIndex) ||
    !Array.isArray(value.paths) || value.paths.length<1 || value.paths.length>8 ||
    value.baseIndex+value.paths.length-1!==index || value.paths.at(-1)!==path ||
    !value.paths.every(p=>localPath(p)&&groupRoot(p)===groupRoot(path)) ||
    pathOnly(value.paths[0])!=='/groups/'+groupRoot(path))return null
  return value
}
function childState(paths:string[],index:number,requested:unknown):Record<string,unknown> {
  const state={...(requested&&typeof requested==='object'?requested:{})} as Record<string,unknown>
  delete state.partySyncPwaTabAnchor
  delete state.partySyncPwaDetailOrigin
  delete state.partySyncChatAnchor
  delete state.partySyncMeetingAnchor
  const path=paths.at(-1)!
  const parent=paths.at(-2)
  if(parent)state.partySyncPwaDetailOrigin={path:parent,index:index-1}
  const id=groupRoot(path),board=paths.find(p=>pathOnly(p)==='/groups/'+id+'/posts')
  if(board){
    state.postListSearch=new URL(board,'https://partysync.invalid').search
    if(pathOnly(path).includes('/recruitments/'))state.fromBoard=true
  }
  const url=new URL(path,'https://partysync.invalid')
  if(url.searchParams.get('chat')==='1')state.partySyncChatAnchor={path:url.pathname,index}
  if(url.searchParams.has('meetingDate'))state.partySyncMeetingAnchor={date:url.searchParams.get('meetingDate'),path:url.pathname+url.search,index}
  return state
}

/** Reuse the shared prefix, discard peer branches, and append only the
 * canonical descendants. POP is followed by a committed-location check,
 * never by an unsequenced navigate(-n); navigate(target). */
export function planPartyHistory(current:PartyHistory|null,index:number,target:string,state:unknown):PartyHistoryStep[]|null {
  const desired=partyRouteChain(target,state,current?.paths)
  if(!desired || !validIndex(index))return null
  const base=current?.baseIndex??index
  const existing=current?.paths??[]
  let common=0
  while(common<existing.length&&common<desired.length&&existing[common]===desired[common])common++
  const steps:PartyHistoryStep[]=[]
  if(common===desired.length && common<=existing.length){
    const destination=base+common-1
    if(destination<index)steps.push({action:'POP',path:desired.at(-1)!,index:destination,paths:desired,delta:destination-index})
    return steps
  }
  let next=common
  if(common<existing.length || existing.length===0){
    const destination=base+common
    if(destination<index)steps.push({action:'POP',path:existing[common],index:destination,paths:existing.slice(0,common+1),delta:destination-index})
    steps.push({action:'REPLACE',path:desired[common],index:destination,paths:desired.slice(0,common+1),state:childState(desired.slice(0,common+1),destination,common===desired.length-1?state:null)})
    next++
  }
  for(let i=next;i<desired.length;i++)steps.push({action:'PUSH',path:desired[i],index:base+i,paths:desired.slice(0,i+1),state:childState(desired.slice(0,i+1),base+i,i===desired.length-1?state:null)})
  return steps
}
export const nativePartyPath=()=>window.location.pathname+window.location.search+window.location.hash
export function stampPartyHistory(step:PartyHistoryStep) {
  if(window.history.state?.idx!==step.index||nativePartyPath()!==step.path)return
  window.history.replaceState({...window.history.state,partySyncHierarchy:{version:3,baseIndex:step.index-step.paths.length+1,paths:step.paths}},'')
}
/** Cold/direct entry: create canonical parents before React Router attaches its
 * popstate listener. Never rewrite an existing validated hierarchy on reload. */
export function prepareAndroidPartyHistory() {
  if(!isAndroidStandalonePwa())return
  const path=nativePartyPath(),old=window.history.state
  const idx=validIndex(old?.idx)?old.idx:0
  if(readPartyHistory(path,idx,old?.partySyncHierarchy))return
  const paths=partyRouteChain(path,old?.usr)
  if(!paths)return
  for(let i=0;i<paths.length;i++){
    const state={idx:idx+i,key:crypto.randomUUID(),usr:childState(paths.slice(0,i+1),idx+i,i===paths.length-1?old?.usr:null),
      partySyncHierarchy:{version:3,baseIndex:idx,paths:paths.slice(0,i+1)}}
    if(i===0)window.history.replaceState(state,'',paths[i])
    else window.history.pushState(state,'',paths[i])
  }
}
