import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, Link } from 'react-router-dom'
import { PartyChat } from '../features/chat/PartyChat'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'

const session={groupId:1,token:'A'.repeat(43),revision:'chat-history',name:'Test Party'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'chat-history'],
    me:{data:{memberId:10,role:'OWNER',nickname:'Owner'}}}),
}))
const json=(data:unknown)=>new Response(JSON.stringify(data),{status:200})
function setup(androidPwa=true) {
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Chrome/144.0 Mobile')
  vi.stubGlobal('matchMedia',(query:string)=>({
    matches: query==='(max-width: 760px)' || (androidPwa && query==='(display-mode: standalone)'),
    addEventListener:vi.fn(),removeEventListener:vi.fn(),
  }))
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    const path=new URL(url,'https://example.test').pathname
    if(path.endsWith('/chat/unread-count'))return json({count:0})
    if(path.endsWith('/chat/messages'))return json({content:[],hasMore:false,nextCursor:null})
    throw new Error('Unexpected '+url)
  }))
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const router=createMemoryRouter([
    {path:'/account/groups',element:<div>내 파티</div>},
    {path:'/groups/:groupId',element:<><UnsavedNavigationGuard/><PartyChat/><Link to="/account/groups">내 파티로</Link></>},
  ],{initialEntries:['/account/groups','/groups/1']})
  window.history.replaceState({idx:1},'')
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return router
}

it('Android 설치형 PWA의 채팅창 뒤로가기는 이전 페이지가 아닌 열린 패널을 닫는다',async()=>{
  const router=setup()
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  expect(router.state.location.search).toContain('chat=1')
  expect(await screen.findByRole('dialog',{name:'파티 공용 대화방'})).toBeInTheDocument()
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
  expect(router.state.location.pathname).toBe('/groups/1')
  expect(router.state.location.search).toBe('')
})

it('Android 채팅에 미전송 메시지가 있으면 뒤로가기 취소 시 초안을 보존한다',async()=>{
  const router=setup()
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  await userEvent.type(await screen.findByLabelText('메시지 작성'),'미전송 채팅')
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(confirm).toHaveBeenCalledWith(expect.stringContaining('채팅 메시지')))
  expect(router.state.location.search).toContain('chat=1')
  expect(screen.getByLabelText('메시지 작성')).toHaveValue('미전송 채팅')
  confirm.mockReturnValue(true)
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
  expect(router.state.location.pathname).toBe('/groups/1')
})

it('일반 모바일 브라우저는 채팅 패널을 기록에 넣지 않고 닫기 전에 초안을 확인한다',async()=>{
  const router=setup(false)
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  expect(router.state.location.search).toBe('')
  await userEvent.type(await screen.findByLabelText('메시지 작성'),'메시지 초안')
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  await userEvent.click(screen.getByRole('button',{name:'파티 공용 대화방 닫기'}))
  expect(screen.getByLabelText('메시지 작성')).toHaveValue('메시지 초안')
  confirm.mockReturnValue(true)
  await userEvent.click(screen.getByRole('button',{name:'파티 공용 대화방 닫기'}))
  expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/groups/1')
})
