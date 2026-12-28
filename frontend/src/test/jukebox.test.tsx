import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Jukebox } from '../features/jukebox/Jukebox'
import { youtubeId, type Playlist, type Track } from '../features/jukebox/api'

const session = { groupId: 1, token: 'A'.repeat(43), revision: 'jukebox-test', name: 'My party' }
vi.mock('../features/member/Auth',()=>({
 useGroupSession:()=>({session,key:['group',1,'jukebox-test']}),
}))
const defaultPlaylist: Playlist = {
 playlistId: 11, groupId: 1, name: '전체 추천곡', isDefault: true,
 trackCount: 0, orderVersion: 0, createdAt: '2026-12-06T00:00:00Z',
}
function setup({ delayRefresh = false, delayRename = false } = {}) {
 let listGetCount = 0
 let releaseRefresh!: () => void
 const refreshBarrier = new Promise<void>(resolve => { releaseRefresh = resolve })
 let releaseRename!: () => void
 const renameBarrier = new Promise<void>(resolve => { releaseRename = resolve })
 let playlists: Playlist[] = delayRename
   ? [defaultPlaylist, {...defaultPlaylist,playlistId:12,name:'다른 목록',isDefault:false}]
   : [defaultPlaylist]
 let tracks: Record<number, Track[]> = { 11: [], 12: [] }
 const fetch = vi.fn(async (url: string, options: RequestInit = {}) => {
   const p = new URL(url,'https://example.test').pathname
   const response = (value:unknown,status=200) => new Response(JSON.stringify(value),{status})
   if (p==='/api/groups/1/jukebox/playlists') {
     if (options.method==='POST') {
       const body=JSON.parse(options.body as string) as { name:string }
       const created={...defaultPlaylist,playlistId:12,name:body.name,isDefault:false}
       playlists=[...playlists,created];tracks={...tracks,12:[]}
       return response(created,201)
     }
     if (delayRefresh && ++listGetCount > 1) await refreshBarrier
     return response(playlists)
   }
   const reorder=p.match(/\/jukebox\/playlists\/(\d+)\/tracks\/order$/)
   if(reorder && options.method==='PUT') {
     const id=Number(reorder[1])
     const body=JSON.parse(options.body as string) as {orderedTrackIds:number[];expectedOrderVersion:number}
     const playlist=playlists.find(x=>x.playlistId===id)!
     if(playlist.orderVersion!==body.expectedOrderVersion)return response({code:'JUKEBOX_CONFLICT'},409)
     tracks[id]=body.orderedTrackIds.map((trackId,position)=>({
       ...tracks[id].find(x=>x.trackId===trackId)!,position
     }))
     playlists=playlists.map(x=>x.playlistId===id?{...x,orderVersion:x.orderVersion+1}:x)
     return response({playlist:playlists.find(x=>x.playlistId===id),tracks:tracks[id]})
   }
   const edit=p.match(/\/jukebox\/playlists\/(\d+)\/tracks\/(\d+)$/)
   if(edit && options.method==='PATCH') {
     const id=Number(edit[1]),trackId=Number(edit[2])
     const body=JSON.parse(options.body as string) as {title:string;artist:string}
     tracks[id]=tracks[id].map(x=>x.trackId===trackId?{...x,...body}:x)
     return response(tracks[id].find(x=>x.trackId===trackId))
   }
   const found=p.match(/\/jukebox\/playlists\/(\d+)(?:\/tracks)?$/)
   if (found) {
     const id=Number(found[1])
     if (options.method==='PATCH') {
       if (delayRename) await renameBarrier
       const {name}=JSON.parse(options.body as string) as {name:string}
       playlists=playlists.map(item=>item.playlistId===id ? {...item,name} : item)
       return response(playlists.find(item=>item.playlistId===id))
     }
     if (p.endsWith('/tracks')&&options.method==='POST') {
       const body=JSON.parse(options.body as string) as { videoId:string }
       const track:Track={trackId:20+tracks[id].length,playlistId:id,provider:'YOUTUBE',addedByMemberId:10,addedByNickname:'Guest',
         createdAt:'2026-12-06T00:00:00Z',videoId:body.videoId,title:'원본 제목 '+body.videoId,
         artist:'공식 채널',position:tracks[id].length}
       tracks[id]=[...tracks[id],track]
       playlists=playlists.map(x=>x.playlistId===id?{...x,trackCount:tracks[id].length,orderVersion:x.orderVersion+1}:x)
       return response(track,201)
     }
     const playlist=playlists.find(x=>x.playlistId===id)
     if (playlist) return response({playlist,tracks:tracks[id]})
   }
   throw new Error('Unexpected '+p+' '+options.method)
 })
 vi.stubGlobal('fetch',fetch)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 render(<QueryClientProvider client={client}><Jukebox/></QueryClientProvider>)
 return {client,fetch,releaseRefresh,releaseRename}
}

it('이름 변경 중 플레이리스트를 전환하면 요청을 시작한 목록만 무효화한다', async () => {
 const {client,fetch,releaseRename}=setup({delayRename:true})
 const prompt=vi.spyOn(window,'prompt').mockReturnValue('수정된 목록')
 const selector=await screen.findByRole('combobox',{name:'플레이리스트 선택'})
 try {
   await userEvent.selectOptions(selector,'12')
   await userEvent.click(await screen.findByRole('button',{name:'이름 변경'}))
   await waitFor(()=>expect(fetch.mock.calls.some(([url,options])=>url.endsWith('/12')&&options?.method==='PATCH')).toBe(true))
   await userEvent.selectOptions(selector,'11')
   releaseRename()
   await screen.findByRole('option',{name:/수정된 목록/})
   const key=['group',1,'jukebox-test','jukebox','playlist']
   expect(client.getQueryState([...key,12])?.isInvalidated).toBe(true)
   expect(client.getQueryState([...key,11])?.isInvalidated).toBe(false)
 } finally {
   releaseRename()
   prompt.mockRestore()
 }
})

it('허용된 YouTube 링크와 ID만 받으며 위조 도메인은 차단한다',()=>{
 expect(youtubeId('https://www.youtube.com/watch?v=M7lc1UVf-VE')).toBe('M7lc1UVf-VE')
 expect(youtubeId('https://youtu.be/M7lc1UVf-VE?t=5')).toBe('M7lc1UVf-VE')
 expect(youtubeId('https://www.youtube.com/shorts/M7lc1UVf-VE')).toBe('M7lc1UVf-VE')
 expect(youtubeId('https://www.youtube-nocookie.com/embed/M7lc1UVf-VE')).toBe('M7lc1UVf-VE')
 expect(youtubeId('https://youtube.com.evil.example/watch?v=M7lc1UVf-VE')).toBeNull()
 expect(youtubeId('javascript:alert(1)')).toBeNull()
 expect(youtubeId('http://youtube.com/watch?v=M7lc1UVf-VE')).toBeNull()
})

it('기본 추천곡이 노출되고 여러 플레이리스트와 곡을 공동 추가한다',async()=>{
 const {fetch}=setup()
 await screen.findByRole('combobox',{name:'플레이리스트 선택'})
 expect(await screen.findByText(/아직 곡이 없습니다/)).toBeInTheDocument()
 await userEvent.click(screen.getByRole('button',{name:'새 플레이리스트'}))
 await userEvent.type(screen.getByRole('textbox',{name:'플레이리스트 이름'}),'주말 게임')
 await userEvent.click(screen.getByRole('button',{name:'플레이리스트 만들기'}))
 await waitFor(()=>expect(screen.getByRole('combobox',{name:'플레이리스트 선택'})).toHaveValue('12'))
 await userEvent.click(screen.getByRole('button',{name:'곡 추가'}))
 await userEvent.type(await screen.findByRole('textbox',{name:'YouTube 영상 링크'}),'https://youtu.be/M7lc1UVf-VE')

 await userEvent.click(screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement)
 await screen.findByRole('button',{name:'원본 제목 M7lc1UVf-VE 재생'})
 const sent=fetch.mock.calls.find(([u,o])=>u.includes('/tracks')&&o?.method==='POST')!
 expect(JSON.parse(sent[1]?.body as string).videoId).toBe('M7lc1UVf-VE')
 expect(screen.getByText(/음악은 각자의 기기에서 독립적으로 재생됩니다/)).toBeInTheDocument()
})

it('유효하지 않은 영상 링크에서는 곡 추가 요청을 보내지 않는다',async()=>{
 const {fetch}=setup()
 await screen.findByRole('combobox',{name:'플레이리스트 선택'})
 await userEvent.click(await screen.findByRole('button',{name:'곡 추가'}))
 await userEvent.type(await screen.findByRole('textbox',{name:'YouTube 영상 링크'}),'https://youtube.com.evil.invalid/v')

 await userEvent.click(screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement)
 expect(await screen.findByRole('alert')).toHaveTextContent(/올바른 YouTube 링크/)
 await waitFor(()=>expect(fetch.mock.calls.filter(([u,o])=>u.includes('/tracks')&&o?.method==='POST')).toHaveLength(0))
})


it('플레이리스트 생성 후 목록 재조회가 지연돼도 새 목록을 유지하고 그 목록에 곡을 추가한다',async()=>{
 const {fetch,releaseRefresh}=setup({delayRefresh:true})
 try {
   await screen.findByRole('combobox',{name:'플레이리스트 선택'})
   await userEvent.click(screen.getByRole('button',{name:'새 플레이리스트'}))
   await userEvent.type(screen.getByRole('textbox',{name:'플레이리스트 이름'}),'새로 만든 목록')
   await userEvent.click(screen.getByRole('button',{name:'플레이리스트 만들기'}))
   await waitFor(()=>expect(screen.getByRole('combobox',{name:'플레이리스트 선택'})).toHaveValue('12'))
   await userEvent.click(await screen.findByRole('button',{name:'곡 추가'}))
   await userEvent.type(await screen.findByRole('textbox',{name:'YouTube 영상 링크'}),
     'https://youtu.be/M7lc1UVf-VE')

   await userEvent.click(screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement)
   await waitFor(()=>expect(fetch.mock.calls.some(([url,init])=>
     url.includes('/playlists/12/tracks')&&init?.method==='POST')).toBe(true))
 } finally {releaseRefresh()}
 await waitFor(()=>expect(screen.getByRole('combobox',{name:'플레이리스트 선택'})).toHaveValue('12'))
})

it('곡 추가 모달을 닫으면 목록·플레이어가 유지되고 입력란이 사라진다',async()=>{
 setup()
 await screen.findByRole('button',{name:'곡 추가'})
 await userEvent.click(screen.getByRole('button',{name:'곡 추가'}))
 const dialog=await screen.findByRole('dialog',{name:/곡 추가/})
 expect(dialog).toHaveTextContent('YouTube 영상 링크')
 await userEvent.click(dialog.querySelector('button[type="button"].button') as HTMLButtonElement)
 await waitFor(()=>expect(screen.queryByRole('dialog',{name:/곡 추가/})).not.toBeInTheDocument())
 expect(screen.getByRole('heading',{name:/재생 목록/})).toBeInTheDocument()
})

it('링크만으로 곡을 등록하고 곡 제목·아티스트를 수정한다',async()=>{
  const {fetch}=setup()
  await screen.findByRole('button',{name:'곡 추가'})
  await userEvent.click(screen.getByRole('button',{name:'곡 추가'}))
  await userEvent.type(screen.getByRole('textbox',{name:'YouTube 영상 링크'}),
    'https://youtu.be/M7lc1UVf-VE')
  await userEvent.click(screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement)
  await screen.findByRole('button',{name:'원본 제목 M7lc1UVf-VE 수정'})
  const sent=fetch.mock.calls.find(([url,opts])=>url.endsWith('/tracks')&&opts?.method==='POST')!
  expect(JSON.parse(sent[1]?.body as string)).toEqual({videoId:'M7lc1UVf-VE'})
  await userEvent.click(screen.getByRole('button',{name:'원본 제목 M7lc1UVf-VE 수정'}))
  await userEvent.clear(screen.getByRole('textbox',{name:'수정할 곡 제목'}))
  await userEvent.type(screen.getByRole('textbox',{name:'수정할 곡 제목'}),'내가 바꾼 제목')
  await userEvent.clear(screen.getByRole('textbox',{name:'수정할 아티스트'}))
  await userEvent.type(screen.getByRole('textbox',{name:'수정할 아티스트'}),'수정한 아티스트')
  await userEvent.click(screen.getByRole('button',{name:'저장'}))
  await screen.findByRole('button',{name:'내가 바꾼 제목 재생'})
  expect(fetch.mock.calls.some(([url,opts])=>url.endsWith('/tracks/20')&&opts?.method==='PATCH')).toBe(true)
})

it('공유 재생 목록 방향키 정렬은 버전과 전체 곡 순서를 서버에 전달한다',async()=>{
  const {fetch}=setup()
  await screen.findByRole('button',{name:'곡 추가'})
  for(const id of ['M7lc1UVf-VE','dQw4w9WgXcQ']){
    await userEvent.click(screen.getByRole('button',{name:'곡 추가'}))
    await userEvent.type(screen.getByRole('textbox',{name:'YouTube 영상 링크'}),'https://youtu.be/'+id)
    await userEvent.click(screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement)
    await screen.findByRole('button',{name:'원본 제목 '+id+' 재생'})
  }
  const handle=screen.getByRole('button',{name:'원본 제목 M7lc1UVf-VE 드래그하여 순서 변경'})
  handle.focus()
  await userEvent.keyboard('{ArrowDown}')
  await waitFor(()=>expect(fetch.mock.calls.some(([url,opts])=>
    url.endsWith('/tracks/order')&&opts?.method==='PUT')).toBe(true))
  const call=fetch.mock.calls.find(([url,opts])=>url.endsWith('/tracks/order')&&opts?.method==='PUT')!
  expect(JSON.parse(call[1]?.body as string)).toEqual({orderedTrackIds:[21,20],expectedOrderVersion:2})
})
