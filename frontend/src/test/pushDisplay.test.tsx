import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PushDisplaySettings } from '../features/pwa/PushDisplaySettings'
import { displayCache, displayKey, readPushDisplayMode, savePushDisplayMode } from '../features/pwa/pushDisplayMode'

const important = ['INSTANT_RECRUITMENT','RECRUITMENT_CREATED','RECRUITMENT_CHANGED','RECRUITMENT_START','RECRUITMENT_CONFIRMED','RECRUITMENT_CANCELLED']
const general = ['RECRUITMENT_FULL','RECRUITMENT_UNANSWERED','RECRUITMENT_CLOSED','BOARD_POLL_CREATED','BOARD_POLL_CLOSED','NOTICE_NEW','COMMENT_NEW','SCHEDULE_CHANGED','WEEKLY_CHECK']
type Card = {title:string;tag?:string;body:string;renotify?:boolean;data:{url:string;scope?:string;eventId?:string;summaryVersion?:number;incomplete?:boolean;overflowIds?:string[];summary?:{id:string;event:string;party:string;group:string}[]}}
type Message = {title:string;body:string;url:string;tag:string;event:string;group:string;party:string;scope:string}
function message(event:string,id:number,group='1',party='친구 파티',scope='account:1'): Message {
  return {title:party+' · '+event,body:'원래 본문',url:'/groups/'+group+'/posts/1',
    tag:'engagement:'+group+':'+id,event,group,party,scope}
}
function worker(initialMode='balanced', cards=new Map<string,Card>(), storage=new Map<string,string>()) {
  let mode=initialMode
  let failure=false
  let listFailure=false
  const failedTags=new Set<string>()
  let putFailure=false
  let matchFailure=false
  let now=Date.now()
  const listeners:Record<string,(event:{data?:{json:()=>unknown};waitUntil:(p:Promise<unknown>)=>void;notification?:{close:()=>void;tag?:string;data:Card['data']}})=>void>={}
  let sequence=0
  const showNotification=vi.fn(async(title:string,options:Omit<Card,'title'>)=>{
    await Promise.resolve()
    cards.set(options.tag||'untagged:'+ ++sequence,{title,...options})
  })
  const getNotifications=vi.fn(async({tag}:{tag?:string}={})=>{
    if(failure||(listFailure&&tag===undefined)||(tag!==undefined&&failedTags.has(tag)))throw new Error('unsupported')
    await Promise.resolve()
    return Array.from(cards.values()).filter(card=>tag===undefined||card.tag===tag)
  })
  const openWindow=vi.fn(async()=>undefined)
  const self={addEventListener:(name:string,handler:typeof listeners[string])=>{listeners[name]=handler},
    registration:{showNotification,getNotifications},location:{origin:'https://party.example'},
    clients:{matchAll:async()=>[],openWindow},skipWaiting:vi.fn()}
  const cache={open:async(name:string)=>name===displayCache
    ? {match:async()=>({text:async()=>mode})}
    : {match:async(key:string)=>{
         if(matchFailure)throw new Error('cache match failed')
         return storage.has(key)?new Response(storage.get(key)):undefined
       },
       put:async(key:string,response:Response)=>{
         if(putFailure)throw new Error('cache put failed')
         storage.set(key,await response.text())
       },
       delete:async(key:string)=>storage.delete(key)}}
  runInNewContext(readFileSync('public/sw.js','utf8'),{self,URL,Response,caches:cache,Date:{now:()=>now}})
  function push(data:unknown) {
    let work:Promise<unknown>=Promise.resolve()
    listeners.push({data:{json:()=>data},waitUntil:p=>{work=p}})
    return work
  }
  function click(card:Card) {
    let work:Promise<unknown>=Promise.resolve()
    listeners.notificationclick({notification:{close:()=>cards.delete(card.tag!),tag:card.tag,data:card.data},waitUntil:p=>{work=p}})
    return work
  }
  function dismiss(card:Card) {
    cards.delete(card.tag!)
    let work:Promise<unknown>=Promise.resolve()
    listeners.notificationclose({notification:{close:()=>{},tag:card.tag,data:card.data},waitUntil:p=>{work=p}})
    return work
  }
  return {cards,storage,push,click,dismiss,openWindow,showNotification,mode:(value:string)=>{mode=value},
    fail:()=>{failure=true},recover:()=>{failure=false;listFailure=false;failedTags.clear()},failList:()=>{listFailure=true},
    failTag:(tag:string)=>{failedTags.add(tag)},failPut:()=>{putFailure=true},
    failMatch:()=>{matchFailure=true},advance:(ms:number)=>{now+=ms}}
}
const summaryTag='partysync:summary:v1:account:1'

it('중요 6종은 개별, 나머지 9종은 하나의 카드로 통합한다',async()=>{
  const w=worker()
  await Promise.all([...important,...general].map((event,index)=>w.push(message(event,index+1))))
  expect(w.cards.size).toBe(7)
  const summary=w.cards.get(summaryTag)!
  expect(summary.title).toBe('새로운 소식 9건')
  expect(summary.data.summary?.map(e=>e.event)).toEqual(general)
  expect(summary.data.url).toBe('/notifications')
  expect(summary.renotify).toBe(false)
  for(let i=0;i<important.length;i++)expect(w.cards.get('engagement:1:'+(i+1))?.data.url).toBe('/groups/1/posts/1')
})
it('최초 상세, 다른 파티 통합, 동시 수신, 동일 발송 재시도 및 제거 후 초기화',async()=>{
  const w=worker()
  const first=message('SCHEDULE_CHANGED',1)
  await w.push(first)
  expect(w.cards.get(summaryTag)).toMatchObject({title:first.title,body:first.body,data:{url:first.url}})
  await Promise.all([w.push(message('BOARD_POLL_CREATED',2,'2','게임 파티')),w.push(message('COMMENT_NEW',3)),w.push(first)])
  const summary=w.cards.get(summaryTag)!
  expect(summary.title).toBe('새로운 소식 3건')
  expect(summary.body).toContain('친구 파티 · 일정 변경, 새 댓글')
  expect(summary.body).toContain('게임 파티 · 새 게시판 투표')
  expect(summary.data.summary).toHaveLength(3)
  w.cards.delete(summaryTag)
  await w.push(message('NOTICE_NEW',4))
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
  expect(w.cards.get(summaryTag)?.data.url).toBe('/groups/1/posts/1')
})
it('통합 클릭은 전체 알림함, 단일 클릭은 상세로 이동하고 새 집계는 1건부터 시작한다',async()=>{
  const w=worker()
  await w.push(message('NOTICE_NEW',1))
  await w.click(w.cards.get(summaryTag)!)
  expect(w.openWindow).toHaveBeenLastCalledWith('https://party.example/groups/1/posts/1')
  await w.push(message('COMMENT_NEW',2))
  await w.push(message('BOARD_POLL_CREATED',3))
  await w.click(w.cards.get(summaryTag)!)
  expect(w.openWindow).toHaveBeenLastCalledWith('https://party.example/notifications')
  await w.push(message('WEEKLY_CHECK',4))
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
})
it('기기 내 계정·게스트별 내용을 섞지 않는다',async()=>{
  const w=worker()
  await w.push(message('NOTICE_NEW',1,'1','계정 A'))
  await w.push(message('NOTICE_NEW',2,'2','계정 B','account:2'))
  await w.push(message('NOTICE_NEW',3,'3','게스트','guest:10'))
  expect(w.cards.size).toBe(3)
  expect(w.cards.get(summaryTag)?.data.summary?.[0].party).toBe('계정 A')
})
it('개별 및 전체 통합 모드에서 수신 이벤트를 재분류하고 기존 카드는 삭제하지 않는다',async()=>{
  const w=worker('individual')
  await w.push(message('NOTICE_NEW',1))
  await w.push(message('RECRUITMENT_CREATED',2))
  expect(w.cards.size).toBe(2)
  w.mode('summary')
  await w.push(message('RECRUITMENT_FULL',3))
  await w.push(message('NOTICE_NEW',4))
  expect(w.cards.size).toBe(3)
  expect(w.cards.get(summaryTag)?.data.summary?.map(e=>e.event)).toEqual(['RECRUITMENT_FULL','NOTICE_NEW'])
})
it('미지원·구버전·손상된 메타데이터의 알림은 기존 개별 카드로 표시한다',async()=>{
  const w=worker()
  w.fail()
  const valid=message('NOTICE_NEW',1)
  await w.push(valid)
  await w.push({...message('NOTICE_NEW',2),event:{toString:null}})
  await w.push({title:'이전 서버',body:'본문',url:'/groups/1',tag:'legacy:1'})
  expect(w.cards.size).toBe(3)
  expect(w.cards.get(valid.tag)?.data.url).toBe(valid.url)
})
it('100건부터 99+ 표시와 안전한 요약을 유지한다',async()=>{
  const w=worker()
  await Promise.all(Array.from({length:103},(_,i)=>w.push(message('NOTICE_NEW',i+1))))
  const card=w.cards.get(summaryTag)!
  expect(card.title).toBe('새로운 소식 99+건')
  expect(card.data.summary).toHaveLength(100)
  expect(w.cards.size).toBe(1)
})
it.each([['balanced','individual','NOTICE_NEW'],['individual','balanced','NOTICE_NEW'],
  ['balanced','summary','RECRUITMENT_CREATED'],['summary','balanced','RECRUITMENT_CREATED'],
  ['summary','individual','COMMENT_NEW'],['individual','summary','COMMENT_NEW']])('모드 %s → %s 변경 뒤 동일 %s 재수신은 기존 카드만 갱신한다',async(from,to,event)=>{
  const w=worker(from)
  const first=message(event,1)
  await w.push(first)
  const existing=Array.from(w.cards.values())[0]
  w.mode(to)
  await w.push(first)
  expect(w.cards.size).toBe(1)
  expect(w.cards.get(existing.tag!)).toMatchObject({
    title:existing.title,body:existing.body,tag:existing.tag,data:{url:existing.data.url},renotify:false,
  })
  expect(w.showNotification).toHaveBeenCalledTimes(2)
  expect(w.cards.get(existing.tag!)?.data.summary).toEqual(existing.data.summary)
  w.cards.delete(existing.tag!)
  await w.push(first)
  expect(w.cards.size).toBe(1)
})
it('중복 카드 갱신 실패가 다른 표시 모드의 새 카드 생성으로 이어지지 않는다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.mode('individual')
  w.showNotification.mockRejectedValueOnce(new Error('refresh failed'))
  await expect(w.push(first)).rejects.toThrow('refresh failed')
  expect(w.cards.size).toBe(1)
  expect(w.cards.has(summaryTag)).toBe(true)
  expect(w.cards.has(first.tag)).toBe(false)
  await w.push(message('NOTICE_NEW',2))
  expect(w.cards.size).toBe(2)
})
it('일정 발송 세대는 별개로 집계하며 동일 세대 재시도만 중복 제외한다',async()=>{
  const w=worker()
  const first={...message('SCHEDULE_CHANGED',1),tag:'schedule:1:42'}
  const second={...first,tag:'schedule:1:42:1'}
  await w.push(first)
  await w.push(second)
  await w.push(second)
  expect(w.cards.get(summaryTag)?.title).toBe('새로운 소식 2건')
  expect(w.cards.get(summaryTag)?.data.summary?.map(e=>e.id)).toEqual([first.tag,second.tag])
})
it('이전 워커 개별 카드도 같은 전역 발송 태그를 유지하며 중복 통합하지 않는다',async()=>{
  const w=worker('summary')
  const first=message('NOTICE_NEW',1)
  w.cards.set(first.tag,{title:first.title,tag:first.tag,body:first.body,data:{url:first.url}})
  await w.push(first)
  expect(w.cards.size).toBe(1)
  expect(w.cards.get(first.tag)?.data.scope).toBe('account:1')
  expect(w.cards.has(summaryTag)).toBe(false)
})
it('99+ 카드의 256개를 초과한 과거 ID도 워커 재시작 및 모드 전환 후 중복 표시하지 않는다',async()=>{
  const w=worker()
  await Promise.all(Array.from({length:357},(_,i)=>w.push(message('NOTICE_NEW',i+1))))
  const overflow=message('NOTICE_NEW',101)
  expect(w.cards.get(summaryTag)?.data.overflowIds).toContain(overflow.tag)
  expect(w.cards.get(summaryTag)?.data.overflowIds).toHaveLength(257)
  const restarted=worker('individual',w.cards,w.storage)
  await restarted.push(overflow)
  expect(w.cards.size).toBe(1)
  expect(w.cards.get(summaryTag)?.title).toBe('새로운 소식 99+건')
  await restarted.push(message('NOTICE_NEW',358))
  expect(w.cards.size).toBe(2)
  expect(w.cards.get(message('NOTICE_NEW',358).tag)).toBeDefined()
})
it('다른 신분의 요약 카드가 같은 이벤트 ID를 포함해도 새 신분의 수신은 억제하지 않는다',async()=>{
  const w=worker()
  await w.push(message('NOTICE_NEW',1))
  await w.push(message('NOTICE_NEW',1,'1','다른 계정','account:2'))
  expect(w.cards.size).toBe(2)
  expect(w.cards.get('partysync:summary:v1:account:2')?.data.scope).toBe('account:2')
})
it.each([0,256])('구버전 99+ 카드의 누락 ID는 제거 전까지 기존 요약에 안전하게 유지한다 (보존 초과 ID %s개)',async count=>{
  const w=worker()
  await Promise.all(Array.from({length:357},(_,i)=>w.push(message('NOTICE_NEW',i+1))))
  const legacy=w.cards.get(summaryTag)!
  delete legacy.data.summaryVersion
  legacy.data.overflowIds=legacy.data.overflowIds!.slice(257-count)
  w.mode('individual')
  await w.push(message('NOTICE_NEW',101))
  expect(w.cards.size).toBe(1)
  expect(w.cards.get(summaryTag)?.data.incomplete).toBe(true)
  expect(w.cards.get(summaryTag)?.title).toBe('새로운 소식 99+건')
  const importantEvent=message('RECRUITMENT_CREATED',358)
  await w.push(importantEvent)
  expect(w.cards.size).toBe(2)
  expect(w.cards.get(importantEvent.tag)?.data.url).toBe(importantEvent.url)
  w.cards.delete(summaryTag)
  await w.push(message('RECRUITMENT_CREATED',359))
  expect(w.cards.has(message('RECRUITMENT_CREATED',359).tag)).toBe(true)
  expect(w.cards.has(summaryTag)).toBe(false)
})
it('전체 조회 실패 시 태그 조회로 활성 통합·개별 카드를 확인한다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.failList()
  w.mode('individual')
  await w.push(first)
  expect(w.cards.size).toBe(1)
  const second=message('NOTICE_NEW',2)
  await w.push(second)
  w.mode('summary')
  await w.push(second)
  expect(w.cards.size).toBe(2)
})
it('워커 재시작 뒤 모든 활성 조회가 실패해도 최근 정상 조회 스냅샷에서 중복을 확인한다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.mode('individual')
  const second=message('NOTICE_NEW',2)
  await w.push(second)
  const restarted=worker('individual',w.cards,w.storage)
  restarted.fail()
  await restarted.push(first)
  restarted.mode('summary')
  await restarted.push(second)
  expect(w.cards.size).toBe(2)
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
  restarted.recover()
  w.cards.delete(summaryTag)
  await restarted.push(message('NOTICE_NEW',3))
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
})
it('조회 실패 중 새 이벤트는 삭제됐을 수 있는 기존 집계를 복원하지 않는다',async()=>{
  const w=worker()
  await w.push(message('NOTICE_NEW',1))
  w.cards.delete(summaryTag)
  w.fail()
  const next=message('NOTICE_NEW',2)
  await w.push(next)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.get(next.tag)?.data.url).toBe(next.url)
  w.recover()
  await w.push(message('NOTICE_NEW',3))
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
})
it('조회 실패 중 신규 개별 표시가 이전 카드의 유효기간을 연장하지 않는다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.cards.delete(summaryTag)
  w.fail()
  w.advance(119*60*1000)
  await w.push(message('NOTICE_NEW',2))
  w.advance(2*60*1000)
  await w.push(first)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.has(first.tag)).toBe(true)
})
it('조회 실패 중 구버전 포화 카드도 미확인 신규 이벤트로 복원하지 않는다',async()=>{
  const w=worker()
  await Promise.all(Array.from({length:100},(_,i)=>w.push(message('NOTICE_NEW',i+1))))
  const legacy=w.cards.get(summaryTag)!
  delete legacy.data.summaryVersion
  // A successful query/refresh snapshots the legacy data.
  await w.push(message('NOTICE_NEW',1))
  w.cards.delete(summaryTag)
  w.fail()
  const next=message('NOTICE_NEW',101)
  await w.push(next)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.has(next.tag)).toBe(true)
})
it('조회 실패 중 카드 제거 이벤트가 전달되면 스냅샷을 제거한다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.fail()
  await w.dismiss(w.cards.get(summaryTag)!)
  const restarted=worker('individual',w.cards,w.storage)
  restarted.fail()
  await restarted.push(first)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.has(first.tag)).toBe(true)
})
it('통합 태그의 부재 확인은 개별 태그 조회 실패와 무관하게 반영한다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  await w.push(message('COMMENT_NEW',2))
  w.cards.delete(summaryTag)
  w.failList()
  w.failTag(first.tag)
  await w.push(first)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.get(first.tag)?.data.url).toBe(first.url)
  const restarted=worker('balanced',w.cards,w.storage)
  restarted.fail()
  await restarted.push(message('COMMENT_NEW',2))
  expect(w.cards.has(summaryTag)).toBe(false)
  restarted.recover()
  await restarted.push(message('NOTICE_NEW',3))
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
})
it('개별 태그의 부재 확인도 통합 태그 조회 실패와 무관하게 반영한다',async()=>{
  const w=worker('individual')
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.cards.delete(first.tag)
  w.failList()
  w.failTag(summaryTag)
  w.showNotification.mockRejectedValueOnce(new Error('show failed'))
  await expect(w.push(first)).rejects.toThrow('show failed')
  const restarted=worker('summary',w.cards,w.storage)
  restarted.fail()
  await restarted.push({...first,body:'다시 수신한 본문'})
  // A stale individual snapshot would refresh the old body instead.
  expect(w.cards.get(first.tag)?.body).toBe('다시 수신한 본문')
  expect(w.cards.has(summaryTag)).toBe(false)
})
it('통합 태그 조회가 성공하면 개별 태그 조회 실패 중에도 보존된 중복을 갱신한다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  await w.push(message('NOTICE_NEW',2))
  w.failList()
  w.failTag(first.tag)
  w.mode('individual')
  await w.push(first)
  expect(w.cards.size).toBe(1)
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(2)
})
it.each(['click','dismiss'] as const)('카드 %s 후 Cache.put 실패 시 이전 스냅샷을 삭제한다',async action=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  await w.push(message('COMMENT_NEW',2))
  expect(w.storage.size).toBe(1)
  w.failPut()
  await w[action](w.cards.get(summaryTag)!)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.storage.size).toBe(0)
  const restarted=worker('individual',w.cards,w.storage)
  restarted.fail()
  await restarted.push(first)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.get(first.tag)?.data.url).toBe(first.url)
  restarted.recover()
  restarted.mode('balanced')
  await restarted.push(message('NOTICE_NEW',3))
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
})
it('재시작 직후 제거 이벤트에서 OS 조회와 캐시 읽기가 실패해도 저장 상태를 무효화한다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  const restarted=worker('individual',w.cards,w.storage)
  restarted.fail()
  restarted.failMatch()
  await restarted.dismiss(w.cards.get(summaryTag)!)
  const nextWorker=worker('individual',w.cards,w.storage)
  nextWorker.fail()
  await nextWorker.push(first)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.has(first.tag)).toBe(true)
})
it('부분 조회로 부재를 확인한 뒤 표시도 실패하면 오래된 스냅샷을 복구하지 않는다',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  await w.push(first)
  w.cards.delete(summaryTag)
  w.failList()
  w.failTag(first.tag)
  w.showNotification.mockRejectedValueOnce(new Error('show failed'))
  await expect(w.push(first)).rejects.toThrow('show failed')
  const restarted=worker('individual',w.cards,w.storage)
  restarted.fail()
  await restarted.push(first)
  expect(w.cards.has(summaryTag)).toBe(false)
  expect(w.cards.has(first.tag)).toBe(true)
})
it('카드 데이터 크기 제한으로 신규 집계가 실패해도 기존 카드 유지 및 개별 fallback 중복 방지',async()=>{
  const w=worker()
  const first=message('NOTICE_NEW',1)
  const second=message('NOTICE_NEW',2)
  await w.push(first)
  w.showNotification.mockRejectedValueOnce(new Error('data too large'))
  await w.push(second)
  expect(w.cards.size).toBe(2)
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
  await w.push(second)
  expect(w.cards.size).toBe(2)
  expect(w.cards.get(summaryTag)?.data.summary).toHaveLength(1)
})
function fakeCache() {
  let stored:string|undefined
  const put=vi.fn(async(_key:string,response:Response)=>{stored=await response.text()})
  const match=vi.fn(async()=>stored===undefined?undefined:new Response(stored))
  const open=vi.fn(async()=>({put,match}))
  vi.stubGlobal('caches',{open})
  return {put,match,open}
}
it('기기 표시 설정은 기본 중요 우선, 저장 후 재진입에서도 유지한다',async()=>{
  const cache=fakeCache()
  expect(await readPushDisplayMode()).toBe('balanced')
  const view=render(<PushDisplaySettings/>)
  const balanced=screen.getByRole('radio',{name:/중요 알림 우선/})
  await waitFor(()=>expect(balanced).toBeEnabled())
  expect(balanced).toBeChecked()
  const summary=screen.getByRole('radio',{name:/^통합 알림/})
  await userEvent.click(summary)
  await waitFor(()=>expect(summary).toBeChecked())
  expect(await readPushDisplayMode()).toBe('summary')
  expect(cache.open).toHaveBeenCalledWith(displayCache)
  expect(cache.put).toHaveBeenCalledWith(displayKey,expect.any(Response))
  view.unmount()
  render(<PushDisplaySettings/>)
  await waitFor(()=>expect(screen.getByRole('radio',{name:/^통합 알림/})).toBeChecked())
})
it('저장 실패는 기존 설정을 유지하며 오류로 표시한다',async()=>{
  const cache=fakeCache()
  await savePushDisplayMode('individual')
  cache.put.mockRejectedValueOnce(new Error('storage blocked'))
  render(<PushDisplaySettings/>)
  const individual=screen.getByRole('radio',{name:/^개별 알림/})
  await waitFor(()=>expect(individual).toBeChecked())
  await userEvent.click(screen.getByRole('radio',{name:/^통합 알림/}))
  await screen.findByRole('alert')
  expect(individual).toBeChecked()
  expect(await readPushDisplayMode()).toBe('individual')
})


it('만료된 즉석 모집 푸시는 표시하지 않고 아직 유효한 푸시와 마감 알림은 유지한다',async()=>{
  const w=worker()
  const expiresAt=Date.now()+60_000
  await w.push({...message('INSTANT_RECRUITMENT',1),expiresAt:String(expiresAt)})
  expect(w.showNotification).toHaveBeenCalledTimes(1)
  w.advance(61_000)
  await w.push({...message('INSTANT_RECRUITMENT',2),expiresAt:String(expiresAt)})
  expect(w.showNotification).toHaveBeenCalledTimes(1)
  // Closure uses the same notification preference/event but has no expiry.
  await w.push(message('INSTANT_RECRUITMENT',3))
  expect(w.showNotification).toHaveBeenCalledTimes(2)
})

 it.each(['balanced','individual','summary'])('기존 성사와 신규 확정 이벤트의 %s 표시 정책을 유지한다',async(mode)=>{
  const w=worker(mode)
  await w.push(message('RECRUITMENT_SUCCESS',1))
  await w.push(message('RECRUITMENT_CONFIRMED',2))
  if(mode==='summary'){
    expect(w.cards.size).toBe(1)
    expect(w.cards.get(summaryTag)?.body).toContain('모임 확정 2건')
  }else{
    expect(w.cards.size).toBe(2)
    expect(w.cards.has(summaryTag)).toBe(false)
  }
})
