import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { JukeboxPlayer } from '../features/jukebox/Player'
import type { Track } from '../features/jukebox/api'

const consentKey = 'partysync.youtube-privacy.v1.0'
beforeEach(() => { window.sessionStorage.removeItem(consentKey) })
afterEach(() => { window.sessionStorage.removeItem(consentKey) })
const tracks:Track[]=[
 {trackId:1,playlistId:1,provider:'YOUTUBE',videoId:'M7lc1UVf-VE',title:'첫 번째 곡',artist:'A',
   addedByMemberId:2,addedByNickname:'A',createdAt:'2026-12-06T00:00:00Z'},
 {trackId:2,playlistId:1,provider:'YOUTUBE',videoId:'dQw4w9WgXcQ',title:'두 번째 곡',artist:'B',
   addedByMemberId:2,addedByNickname:'A',createdAt:'2026-12-06T00:00:00Z'},
]

it('YouTube 종료 이벤트가 자동 다음 곡으로 이동하고 반복 한 곡 설정을 따른다',async()=>{
 const loads:string[]=[]
 let stateChange:(event:{data:number})=>void=()=>{}
 class MockPlayer {
   constructor(_node:HTMLElement,options:{events:{onReady:()=>void;onStateChange:(event:{data:number})=>void}}){
     stateChange=options.events.onStateChange
     queueMicrotask(()=>options.events.onReady())
   }
   loadVideoById(id:string){loads.push(id)}
   cueVideoById(){}
   playVideo(){}
   pauseVideo(){}
   destroy(){}
 }
 vi.stubGlobal('YT',{Player:MockPlayer,PlayerState:{ENDED:0}})
 try {
   render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   await userEvent.click(screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/}))
   await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
   await waitFor(()=>expect(screen.getByText('첫 번째 곡',{selector:'.jukebox-playing-title'})).toBeInTheDocument())
   await act(async()=>{stateChange({data:0})})
   await waitFor(()=>expect(loads.at(-1)).toBe('dQw4w9WgXcQ'))
   await userEvent.selectOptions(screen.getByRole('combobox',{name:'반복 방식'}),'one')
   await act(async()=>{stateChange({data:0})})
   await waitFor(()=>expect(loads.at(-1)).toBe('dQw4w9WgXcQ'))
 } finally {vi.unstubAllGlobals()}
})


it('플레이어 초기화 중 곡을 변경해도 마지막으로 선택한 곡만 재생한다',async()=>{
 const loaded:string[]=[]
 let ready:(()=>void)|null=null
 class SlowPlayer {
   constructor(_node:HTMLElement,options:{events:{onReady:()=>void}}){
     ready=options.events.onReady
   }
   loadVideoById(id:string){loaded.push(id)}
   cueVideoById(){}
   playVideo(){}
   pauseVideo(){}
   destroy(){}
 }
 vi.stubGlobal('YT',{Player:SlowPlayer,PlayerState:{ENDED:0}})
 try {
   render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   await userEvent.click(screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/}))
   await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
   await waitFor(()=>expect(ready).not.toBeNull())
   await userEvent.click(screen.getByRole('button',{name:'두 번째 곡 재생'}))
   expect(loaded).toHaveLength(0)
   await act(async()=>{ready?.()})
   await waitFor(()=>expect(loaded).toEqual(['dQw4w9WgXcQ']))
   expect(screen.getByText('두 번째 곡',{selector:'.jukebox-playing-title'})).toBeInTheDocument()
 } finally {vi.unstubAllGlobals()}
})

it('동의 없이 외부 API를 호출하지 않으며 동의 취소 시 재생을 중단한다',async()=>{
 const pauses:number[]=[]
 const destroys:number[]=[]
 class MockPlayer {
   constructor(_element:HTMLElement,opts:{events:{onReady:()=>void}}) { queueMicrotask(opts.events.onReady) }
   loadVideoById(){}
   cueVideoById(){}
   playVideo(){}
   pauseVideo(){pauses.push(1)}
   destroy(){destroys.push(1)}
 }
 vi.stubGlobal('YT',{Player:MockPlayer,PlayerState:{ENDED:0}})
 try {
   render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   const button=screen.getByRole('button',{name:'첫 번째 곡 재생'})
   const check=screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/})
   expect(button).toBeDisabled()
   expect(window.sessionStorage.getItem(consentKey)).toBeNull()
   expect(screen.getByRole('link',{name:'YouTube 이용약관'})).toHaveAttribute('href','https://www.youtube.com/t/terms')
   expect(screen.getByRole('link',{name:'Google 개인정보 처리방침'})).toHaveAttribute('href','https://policies.google.com/privacy')
   expect(screen.getByRole('link',{name:'PartySync 개인정보 처리방침'})).toHaveAttribute('href','/legal/privacy')
   await userEvent.click(check)
   expect(button).toBeEnabled()
   expect(window.sessionStorage.getItem(consentKey)).toBe('agreed')
   await userEvent.click(button)
   await waitFor(()=>expect(screen.getByText('첫 번째 곡',{selector:'.jukebox-playing-title'})).toBeInTheDocument())
   await userEvent.click(check)
   expect(button).toBeDisabled()
   expect(window.sessionStorage.getItem(consentKey)).toBeNull()
   expect(pauses.length).toBeGreaterThan(0)
   expect(destroys.length).toBeGreaterThan(0)
 } finally {vi.unstubAllGlobals()}
})

it('동의 취소와 재동의 사이에 도착한 이전 플레이어의 준비 이벤트는 무시한다',async()=>{
 const readyCallbacks:(()=>void)[]=[]
 const playing:string[]=[]
 let currentVideoId=''
 class DelayedPlayer {
   constructor(_element:HTMLElement,opts:{videoId:string;events:{onReady:()=>void}}) {
     currentVideoId=opts.videoId
     readyCallbacks.push(opts.events.onReady)
   }
   loadVideoById(id:string){currentVideoId=id;playing.push(id)}
   cueVideoById(){}
   playVideo(){playing.push(currentVideoId)}
   pauseVideo(){}
   destroy(){}
 }
 vi.stubGlobal('YT',{Player:DelayedPlayer,PlayerState:{ENDED:0}})
 try {
   render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   const checkbox=screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/})
   await userEvent.click(checkbox)
   await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
   await waitFor(()=>expect(readyCallbacks).toHaveLength(1))
   await userEvent.click(checkbox)
   await userEvent.click(checkbox)
   await userEvent.click(screen.getByRole('button',{name:'두 번째 곡 재생'}))
   await waitFor(()=>expect(readyCallbacks).toHaveLength(2))
   await act(async()=>{readyCallbacks[0]()})
   expect(playing).toHaveLength(0)
   await act(async()=>{readyCallbacks[1]()})
   expect(playing.at(-1)).toBe('dQw4w9WgXcQ')
 } finally {vi.unstubAllGlobals()}
})

it('YouTube가 target div를 iframe으로 교체해도 동의 취소 후 새 플레이어를 붙인다',async()=>{
 const targets:HTMLElement[]=[]
 let destroys=0
 class ReplaceNodePlayer {
   private frame:HTMLIFrameElement
   constructor(node:HTMLElement,opts:{events:{onReady:()=>void}}) {
     targets.push(node)
     this.frame=document.createElement('iframe')
     node.replaceWith(this.frame)
     queueMicrotask(opts.events.onReady)
   }
   loadVideoById(){}
   cueVideoById(){}
   playVideo(){}
   pauseVideo(){}
   destroy(){destroys++;this.frame.remove()}
 }
 vi.stubGlobal('YT',{Player:ReplaceNodePlayer,PlayerState:{ENDED:0}})
 try {
   const {container}=render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   const checkbox=screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/})
   await userEvent.click(checkbox)
   await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
   await waitFor(()=>expect(targets).toHaveLength(1))
   expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(1)
   await userEvent.click(checkbox)
   expect(destroys).toBe(1)
   expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(0)
   await userEvent.click(checkbox)
   await userEvent.click(screen.getByRole('button',{name:'두 번째 곡 재생'}))
   await waitFor(()=>expect(targets).toHaveLength(2))
   expect(targets[0]).not.toBe(targets[1])
   expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(1)
 } finally {vi.unstubAllGlobals()}
})

it('onReady 이전 철회 시 pauseVideo를 호출하지 않고 destroy 실패에도 iframe과 상태를 정리한다',async()=>{
 let ready:(()=>void)|null=null
 let pauseCalls=0
 let destroyCalls=0
 let instances=0
 class NotReadyPlayer {
   constructor(node:HTMLElement,opts:{events:{onReady:()=>void}}) {
     instances++
     ready=opts.events.onReady
     node.replaceWith(document.createElement('iframe'))
   }
   loadVideoById(){}
   cueVideoById(){}
   playVideo(){}
   pauseVideo(){pauseCalls++;throw new Error('Player is not ready')}
   destroy(){destroyCalls++;throw new Error('Destroy failed')}
 }
 vi.stubGlobal('YT',{Player:NotReadyPlayer,PlayerState:{ENDED:0}})
 try {
   const {container}=render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   const consent=screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/})
   await userEvent.click(consent)
   await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
   await waitFor(()=>expect(instances).toBe(1))
   expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(1)
   await userEvent.click(consent)
   expect(pauseCalls).toBe(0)
   expect(destroyCalls).toBe(1)
   expect(container.querySelectorAll('.jukebox-iframe-mount iframe')).toHaveLength(0)
   expect(screen.queryByText('첫 번째 곡',{selector:'.jukebox-playing-title'})).not.toBeInTheDocument()
   expect(screen.getByRole('button',{name:'첫 번째 곡 재생'})).toBeDisabled()
   await act(async()=>{ready?.()})
   await userEvent.click(consent)
   await userEvent.click(screen.getByRole('button',{name:'두 번째 곡 재생'}))
   await waitFor(()=>expect(instances).toBe(2))
 } finally {vi.unstubAllGlobals()}
})

it('YT API 스크립트 로드 전 철회와 재동의 시 최신 요청만 플레이어를 생성한다',async()=>{
 const existing=new Set(document.querySelectorAll('script'))
 const originalCallback=window.onYouTubeIframeAPIReady
 let instances=0
 class LoadedPlayer {
   constructor(_node:HTMLElement,opts:{events:{onReady:()=>void}}) {
     instances++
     queueMicrotask(opts.events.onReady)
   }
   loadVideoById(){}
   cueVideoById(){}
   playVideo(){}
   pauseVideo(){}
   destroy(){}
 }
 vi.stubGlobal('YT',undefined)
 try {
   render(<JukeboxPlayer playlistId={1} tracks={tracks}/>)
   const consent=screen.getByRole('checkbox',{name:/YouTube 이용약관과 PartySync 개인정보 처리방침을 확인/})
   await userEvent.click(consent)
   await userEvent.click(screen.getByRole('button',{name:'첫 번째 곡 재생'}))
   await waitFor(()=>expect(Array.from(document.querySelectorAll('script')).filter(node=>node.src.includes('youtube.com/iframe_api')).length).toBeGreaterThan(0))
   await userEvent.click(consent)
   await userEvent.click(consent)
   await userEvent.click(screen.getByRole('button',{name:'두 번째 곡 재생'}))
   vi.stubGlobal('YT',{Player:LoadedPlayer,PlayerState:{ENDED:0}})
   await act(async()=>{window.onYouTubeIframeAPIReady?.()})
   await waitFor(()=>expect(instances).toBe(1))
   expect(screen.getByText('두 번째 곡',{selector:'.jukebox-playing-title'})).toBeInTheDocument()
 } finally {
   for(const node of document.querySelectorAll('script'))if(!existing.has(node))node.remove()
   window.onYouTubeIframeAPIReady=originalCallback
   vi.unstubAllGlobals()
 }
})
