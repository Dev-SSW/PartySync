import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createBrowserRouter, createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MonthlyAvailability } from '../features/availability/MonthlyAvailability'

const session={groupId:1,token:'A'.repeat(43),revision:'history',name:'Sample'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'history'],me:{data:{memberId:10,role:'OWNER'}}}),
}))
function setup(initialPath='/groups/1?date=2030-01-01',androidPwa=true,browser=false){
  vi.spyOn(navigator,'userAgent','get').mockReturnValue(androidPwa?'Android Chrome/144':'Android Chrome/144')
  vi.stubGlobal('matchMedia',(query:string)=>({
    matches:androidPwa&&query==='(display-mode: standalone)',
    addEventListener:vi.fn(),removeEventListener:vi.fn(),
  }))
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    const path=new URL(url,'https://example.test').pathname
    if(path.includes('/recruitments'))return new Response(JSON.stringify({
      content:[],page:0,size:12,totalElements:0,hasNext:false,
    }),{status:200})
    if(path.includes('availability'))return new Response(JSON.stringify({groupId:1,days:[]}),{status:200})
    throw new Error('Unexpected '+url)
  }))
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const routes=[{path:'/groups/:groupId',element:<><UnsavedNavigationGuard/><MonthlyAvailability
    members={[{memberId:10,nickname:'Host',role:'OWNER',joinedAt:''}]}
    memberId={10} onBusy={vi.fn()} /></>}]
  if(browser)window.history.replaceState({idx:0,usr:null,key:'default'},'',initialPath)
  const router=browser?createBrowserRouter(routes):createMemoryRouter(routes,{initialEntries:[initialPath]})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return router
}
it('Android PWA에서는 모임 투표 모달을 열면 URL 기록에 남고 뒤로 가기로 모달만 닫는다',async()=>{
  const router=setup()
  await userEvent.click(await screen.findByRole('button',{name:'모임 투표'}))
  expect(router.state.location.search).toContain('meetingDate=2030-01-01')
  expect(await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})).toBeInTheDocument()
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'1월 1일 모임 투표'})).not.toBeInTheDocument())
  expect(router.state.location.pathname+router.state.location.search).toBe('/groups/1?date=2030-01-01')
})
it('Android PWA 모임 작성 중에는 시스템 뒤로 가기로 작성 초안이 사라지지 않는다',async()=>{
  const router=setup()
  await userEvent.click(await screen.findByRole('button',{name:'모임 투표'}))
  const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
  await userEvent.click(within(dialog).getByRole('button',{name:'새 모임 만들기'}))
  await userEvent.type(within(dialog).getByRole('textbox',{name:'모임 제목'}),'초안 보존')
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(confirm).toHaveBeenCalledWith(expect.stringContaining('모임 모집 내용')))
  expect(router.state.location.search).toContain('meetingDate=2030-01-01')
  expect(within(dialog).getByRole('textbox',{name:'모임 제목'})).toHaveValue('초안 보존')
  confirm.mockReturnValue(true)
  await act(async()=>{await router.navigate(-1)})
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'1월 1일 모임 투표'})).not.toBeInTheDocument())
})
it('일반 모바일 브라우저는 모달이 열려도 URL 기록을 추가하지 않는다',async()=>{
  const router=setup('/groups/1?date=2030-01-01',false)
  await userEvent.click(await screen.findByRole('button',{name:'모임 투표'}))
  expect(await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})).toBeInTheDocument()
  expect(router.state.location.search).toBe('?date=2030-01-01')
})
it('외부에서 모달 URL로 직접 들어와 닫으면 가짜 이전 화면을 만들지 않는다',async()=>{
  const router=setup('/groups/1?date=2030-01-01&meetingDate=2030-01-01')
  const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
  await userEvent.click(within(dialog).getByRole('button',{name:'닫기'}))
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'1월 1일 모임 투표'})).not.toBeInTheDocument())
  expect(router.state.location.search).toBe('?date=2030-01-01')
  expect(router.state.historyAction).toBe('REPLACE')
})

it('실제 브라우저에서 모임 모달 반복 닫기는 원래 캘린더 이력 하나만 남긴다',async()=>{
  const before=window.location.pathname+window.location.search
  const router=setup('/groups/1?date=2030-01-01',true,true)
  try{
    for(let i=0;i<3;i++){
      await userEvent.click(await screen.findByRole('button',{name:'모임 투표'}))
      const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
      expect(window.history.state?.idx).toBe(1)
      await userEvent.click(within(dialog).getByRole('button',{name:'닫기'}))
      await waitFor(()=>{
        expect(router.state.location.search).toBe('?date=2030-01-01')
        expect(window.history.state?.idx).toBe(0)
      })
    }
  }finally{router.dispose();window.history.replaceState(null,'',before)}
},15000)
