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
function setup() {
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
 return {fetch}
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
 await screen.findByText('전체 추천곡')
 expect(await screen.findByText(/곡을 추가하면/)).toBeInTheDocument()
 await userEvent.type(screen.getByRole('textbox',{name:'새 플레이리스트 이름'}),'주말 게임')
 await userEvent.click(screen.getByRole('button',{name:'추가'}))
 await screen.findByRole('button',{name:/주말 게임/})
 await userEvent.type(await screen.findByRole('textbox',{name:'YouTube 영상 링크'}),'https://youtu.be/M7lc1UVf-VE')
 await userEvent.type(screen.getByRole('textbox',{name:'곡 제목'}),'Demo track')
 await userEvent.click(screen.getByRole('button',{name:'곡 추가'}))
 await screen.findByRole('button',{name:'Demo track 재생'})
 const sent=fetch.mock.calls.find(([u,o])=>u.includes('/tracks')&&o?.method==='POST')!
 expect(JSON.parse(sent[1]?.body as string).videoId).toBe('M7lc1UVf-VE')
 expect(screen.getByText(/각자 다른 곡을 독립적으로 듣습니다/)).toBeInTheDocument()
})

it('유효하지 않은 영상 링크에서는 곡 추가 요청을 보내지 않는다',async()=>{
 const {fetch}=setup()
 await screen.findByText('전체 추천곡')
 await userEvent.type(await screen.findByRole('textbox',{name:'YouTube 영상 링크'}),'https://youtube.com.evil.invalid/v')
 await userEvent.type(screen.getByRole('textbox',{name:'곡 제목'}),'Demo track')
 await userEvent.click(screen.getByRole('button',{name:'곡 추가'}))
 expect(await screen.findByRole('alert')).toHaveTextContent(/올바른 YouTube 링크/)
 await waitFor(()=>expect(fetch.mock.calls.filter(([u,o])=>u.includes('/tracks')&&o?.method==='POST')).toHaveLength(0))
})
