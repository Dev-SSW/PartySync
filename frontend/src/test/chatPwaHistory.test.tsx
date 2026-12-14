import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider, Link, Outlet } from 'react-router-dom'
import { PartyChat } from '../features/chat/PartyChat'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'

const session={groupId:1,token:'A'.repeat(43),revision:'chat-history',name:'Test Party'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'chat-history'],
    me:{data:{memberId:10,role:'OWNER',nickname:'Owner'}}}),
}))
const json=(data:unknown)=>new Response(JSON.stringify(data),{status:200})
function setup(androidPwa=true, withPoll=false, startOnPoll=false) {
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Chrome/144.0 Mobile')
  vi.stubGlobal('matchMedia',(query:string)=>({
    matches: query==='(max-width: 760px)' || (androidPwa && query==='(display-mode: standalone)'),
    addEventListener:vi.fn(),removeEventListener:vi.fn(),
  }))
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    const path=new URL(url,'https://example.test').pathname
    if(path.endsWith('/chat/unread-count'))return json({count:0})
    if(path.endsWith('/chat/messages'))return json({content:withPoll?[{
      messageId:12,groupId:1,authorMemberId:15,authorNickname:'시스템',
      content:'새 게시판 투표 확인',createdAt:'2026-12-13T10:00:00Z',
      messageType:'BOARD_POLL',targetPostId:71,
    }]:[],hasMore:false,nextCursor:null})
    if(path.endsWith('/chat/read'))return new Response(null,{status:204})
    throw new Error('Unexpected '+url)
  }))
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const router=createMemoryRouter([
    {path:'/account/groups',element:<div>내 파티</div>},
    {path:'/groups/:groupId',element:<><UnsavedNavigationGuard/><PartyChat/><Link to="/account/groups">내 파티로</Link><Outlet/></>,
      children:[{index:true,element:<div>파티 홈</div>},
        {path:'posts/:postId',element:<div>게시판 투표 상세 화면</div>}]},
  ],{initialEntries:['/account/groups', startOnPoll ? '/groups/1/posts/71' : '/groups/1']})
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

it('일반 브라우저에서 채팅의 투표 확인 링크로 이동하면 패널과 본문 스크롤 잠금이 풀린다',async()=>{
  const router=setup(false,true)
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  await userEvent.click(await screen.findByRole('link',{name:'투표 확인'}))
  await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/posts/71')
  )
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
  expect(screen.getByText('게시판 투표 상세 화면')).toBeInTheDocument()
  expect(document.body.style.overflow).not.toBe('hidden')
})

it('일반 브라우저에서 채팅 초안이 있으면 투표 링크 이동 취소 시 패널을 유지하고 승인 시에만 닫는다',async()=>{
  const router=setup(false,true)
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  await userEvent.type(await screen.findByLabelText('메시지 작성'),'전송하지 않은 내용')
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  await userEvent.click(await screen.findByRole('link',{name:'투표 확인'}))
  await waitFor(()=>expect(confirm).toHaveBeenCalled())
  expect(router.state.location.pathname).toBe('/groups/1')
  expect(screen.getByLabelText('메시지 작성')).toHaveValue('전송하지 않은 내용')
  expect(screen.getByRole('dialog',{name:'파티 공용 대화방'})).toBeInTheDocument()
  expect(document.body.style.overflow).toBe('hidden')
  confirm.mockReturnValue(true)
  await userEvent.click(screen.getByRole('link',{name:'투표 확인'}))
  await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/posts/71'))
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
  expect(document.body.style.overflow).not.toBe('hidden')
})

it('Android standalone PWA에서 채팅 내 투표 링크 이동은 URL과 채팅 패널을 함께 전환한다',async()=>{
  const router=setup(true,true)
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  expect(router.state.location.search).toContain('chat=1')
  await userEvent.click(await screen.findByRole('link',{name:'투표 확인'}))
  await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/posts/71'))
  expect(router.state.location.search).not.toContain('chat=1')
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
})

it('일반 브라우저의 현재 게시글을 가리키는 채팅 링크도 클릭 시 패널이 닫힌다',async()=>{
  const router=setup(false,true,true)
  const beforeKey=router.state.location.key
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  await userEvent.click(await screen.findByRole('link',{name:'투표 확인'}))
  await waitFor(()=>expect(router.state.location.key).not.toBe(beforeKey))
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
  expect(screen.getByText('게시판 투표 상세 화면')).toBeInTheDocument()
  expect(document.body.style.overflow).not.toBe('hidden')
})

it('동일 경로의 채팅 투표 링크를 누를 때에도 미전송 초안 폐기 취소·승인이 적용된다',async()=>{
  const router=setup(false,true,true)
  await userEvent.click(screen.getByRole('button',{name:'파티 대화방'}))
  await userEvent.type(await screen.findByLabelText('메시지 작성'),'현재 게시글에서 쓰던 초안')
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const beforeKey=router.state.location.key
  await userEvent.click(screen.getByRole('link',{name:'투표 확인'}))
  expect(confirm).toHaveBeenCalled()
  expect(router.state.location.key).toBe(beforeKey)
  expect(screen.getByLabelText('메시지 작성')).toHaveValue('현재 게시글에서 쓰던 초안')
  confirm.mockReturnValue(true)
  await userEvent.click(screen.getByRole('link',{name:'투표 확인'}))
  await waitFor(()=>expect(router.state.location.key).not.toBe(beforeKey))
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
})
