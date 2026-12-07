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
 trackCount: 0, createdAt: '2026-12-06T00:00:00Z',
}
function setup({ delayRefresh = false } = {}) {
 let listGetCount = 0
 let releaseRefresh!: () => void
 const refreshBarrier = new Promise<void>(resolve => { releaseRefresh = resolve })
 let playlists: Playlist[] = [defaultPlaylist]
 let tracks: Record<number, Track[]> = { 11: [] }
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
   const found=p.match(/\/jukebox\/playlists\/(\d+)(?:\/tracks)?$/)
   if (found) {
     const id=Number(found[1])
     if (p.endsWith('/tracks')&&options.method==='POST') {
       const body=JSON.parse(options.body as string) as { videoId:string;title:string;artist:string }
       const track:Track={trackId:20,playlistId:id,provider:'YOUTUBE',addedByMemberId:10,addedByNickname:'Guest',
         createdAt:'2026-12-06T00:00:00Z',...body}
       tracks[id]=[...tracks[id],track]
       playlists=playlists.map(x=>x.playlistId===id?{...x,trackCount:tracks[id].length}:x)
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
 return {fetch,releaseRefresh:()=>releaseRefresh()}
}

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
 await userEvent.type(screen.getByRole('textbox',{name:'곡 제목'}),'Demo track')
 await userEvent.click(screen.getByRole('dialog').querySelector('button[type="submit"]') as HTMLButtonElement)
 await screen.findByRole('button',{name:'Demo track 재생'})
 const sent=fetch.mock.calls.find(([u,o])=>u.includes('/tracks')&&o?.method==='POST')!
 expect(JSON.parse(sent[1]?.body as string).videoId).toBe('M7lc1UVf-VE')
 expect(screen.getByText(/음악은 각자의 기기에서 독립적으로 재생됩니다/)).toBeInTheDocument()
})

it('유효하지 않은 영상 링크에서는 곡 추가 요청을 보내지 않는다',async()=>{
 const {fetch}=setup()
 await screen.findByRole('combobox',{name:'플레이리스트 선택'})
 await userEvent.click(await screen.findByRole('button',{name:'곡 추가'}))
 await userEvent.type(await screen.findByRole('textbox',{name:'YouTube 영상 링크'}),'https://youtube.com.evil.invalid/v')
 await userEvent.type(screen.getByRole('textbox',{name:'곡 제목'}),'Demo track')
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
   await userEvent.type(screen.getByRole('textbox',{name:'곡 제목'}),'선택 유지 검사')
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
