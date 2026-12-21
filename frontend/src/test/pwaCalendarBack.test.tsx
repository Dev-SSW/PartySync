import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBrowserRouter, createMemoryRouter, RouterProvider } from 'react-router-dom'
import { prepareAndroidPartyHistory } from '../features/pwa/navigation'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MonthlyAvailability } from '../features/availability/MonthlyAvailability'

const session={groupId:1,token:'A'.repeat(43),revision:'history',name:'Sample'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'history'],me:{data:{memberId:10,role:'OWNER'}}}),
}))
const meeting = { recruitmentId: 1, title: '신년 모임', startsAt: '2030-01-01T19:00:00+09:00', participatingCount: 1, capacity: 4, status: 'OPEN' }

function setup(initialPath='/groups/1/calendar?date=2030-01-01',androidPwa=true,browser=false){
  vi.spyOn(navigator,'userAgent','get').mockReturnValue(androidPwa?'Android Chrome/144':'Android Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({
    matches:androidPwa&&query==='(display-mode: standalone)',
    addEventListener:vi.fn(),removeEventListener:vi.fn(),
  }))
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    const path=new URL(url,'https://example.test').pathname
    if(path.endsWith('/recruitments/calendar'))return new Response(JSON.stringify([{date:'2030-01-01',count:1,meetings:[meeting]}]),{status:200})
    if(path.endsWith('/recruitments/1')) return Response.json({...meeting, responseDeadline: '2030-01-01T18:00:00+09:00', participants: []})
    if(path.includes('/recruitments'))return new Response(JSON.stringify({
      content:[],page:0,size:12,totalElements:0,hasNext:false,
    }),{status:200})
    if(path.includes('availability'))return new Response(JSON.stringify({groupId:1,days:[]}),{status:200})
    throw new Error('Unexpected '+url)
  }))
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const routes=[{path:'/groups/:groupId',element:<div>파티 홈</div>},{path:'/groups/:groupId/calendar',element:<><UnsavedNavigationGuard/><MonthlyAvailability
    members={[{memberId:10,nickname:'Host',role:'OWNER',joinedAt:''}]}
    memberId={10} onBusy={vi.fn()} /></>}]
  if(browser){
    window.history.replaceState({idx:0,usr:null,key:'default'},'',initialPath)
    prepareAndroidPartyHistory()
  }
  const router=browser?createBrowserRouter(routes):createMemoryRouter(routes,{initialEntries:[initialPath]})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return router
}
it('Android PWA에서는 모임 투표 모달을 열면 URL 기록에 남고 뒤로 가기로 모달만 닫는다',async()=>{
  const router=setup()
  await waitFor(()=>expect(screen.getByRole('button',{name:/신년 모임/})).toBeEnabled())
  await userEvent.click(screen.getByRole('button',{name:/신년 모임/}))
  expect(router.state.location.search).toContain('meetingDate=2030-01-01')
  expect(await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})).toBeInTheDocument()
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'1월 1일 모임 투표'})).not.toBeInTheDocument())
  expect(router.state.location.pathname+router.state.location.search).toBe('/groups/1/calendar?date=2030-01-01')
})
it('Android PWA 날짜별 목록은 생성 버튼을 제공하지 않는다',async()=>{
  setup()
  await waitFor(()=>expect(screen.getByRole('button',{name:/신년 모임/})).toBeEnabled())
  await userEvent.click(screen.getByRole('button',{name:/신년 모임/}))
  const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
  expect(within(dialog).queryByRole('button',{name:'새 모임 만들기'})).not.toBeInTheDocument()
})
it('일반 모바일 브라우저는 모달이 열려도 URL 기록을 추가하지 않는다',async()=>{
  const router=setup('/groups/1/calendar?date=2030-01-01',false)
  await waitFor(()=>expect(screen.getByRole('button',{name:/신년 모임/})).toBeEnabled())
  await userEvent.click(screen.getByRole('button',{name:/신년 모임/}))
  expect(await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})).toBeInTheDocument()
  expect(router.state.location.search).toBe('?date=2030-01-01')
})
it('외부에서 모달 URL로 직접 들어와 닫으면 가짜 이전 화면을 만들지 않는다',async()=>{
  const router=setup('/groups/1/calendar?date=2030-01-01&meetingDate=2030-01-01')
  const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
  await userEvent.click(within(dialog).getByRole('button',{name:'닫기'}))
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'1월 1일 모임 투표'})).not.toBeInTheDocument())
  expect(router.state.location.search).toBe('?date=2030-01-01')
  expect(router.state.historyAction).toBe('REPLACE')
})

it('실제 브라우저에서 모임 모달 반복 닫기는 원래 캘린더 이력 하나만 남긴다',async()=>{
  const before=window.location.pathname+window.location.search
  const router=setup('/groups/1/calendar?date=2030-01-01',true,true)
  try{
    for(let i=0;i<3;i++){
      await waitFor(()=>expect(screen.getByRole('button',{name:/신년 모임/})).toBeEnabled())
      await userEvent.click(screen.getByRole('button',{name:/신년 모임/}))
      const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
      expect(window.history.state?.idx).toBe(2)
      await userEvent.click(within(dialog).getByRole('button',{name:'닫기'}))
      await waitFor(()=>{
        expect(router.state.location.search).toBe('?date=2030-01-01')
        expect(window.history.state?.idx).toBe(1)
      })
    }
  }finally{router.dispose();window.history.replaceState(null,'',before)}
},15000)
