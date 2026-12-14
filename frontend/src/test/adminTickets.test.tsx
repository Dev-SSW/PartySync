import {render,screen,waitFor} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import {createMemoryRouter,RouterProvider} from 'react-router-dom'
import {AdminEntry} from '../pages/ServiceDesk'

vi.mock('../features/account/AccountAuth',()=>({
  useAccount:()=>({ready:true,restoring:false,
    account:{user:{userId:1,loginId:'operator'},revision:'admin-session-1'},
    credentials:{token:'u_'+'K'.repeat(43)}}),
}))
const json=(value:unknown)=>new Response(JSON.stringify(value),{status:200})
const ticket=(id:number)=>({id,kind:'INQUIRY',category:'OTHER',title:'외부 계정 문의 '+id,
  content:'관리자에게 전달되는 문의',status:'RECEIVED',groupId:null,targetType:null,
  targetId:null,response:null,createdAt:'2026-12-14T08:00:00Z',updatedAt:'2026-12-14T08:00:00Z'})

it('관리자 문의·신고는 자동 폴링 없이 요청 시에만 새로고침하고 다른 계정 접수를 페이지로 조회한다',async()=>{
  const fetch=vi.fn(async(url:string)=>{
    if(url.endsWith('/service/admin/me'))return json({isAdmin:true})
    if(url.includes('/service/admin/tickets/page?')){
      const page=Number(new URL(url,'https://test.invalid').searchParams.get('page'))
      return json({content:[ticket(page===0?201:101)],page,size:50,totalElements:125,hasNext:page<2})
    }
    throw new Error('Unexpected '+url)
  })
  vi.stubGlobal('fetch',fetch)
  vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:vi.fn(),removeEventListener:vi.fn()}))
  const router=createMemoryRouter([{path:'/admin/tickets',element:<AdminEntry tab="tickets"/>}],
    {initialEntries:['/admin/tickets']})
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  expect(await screen.findByText(/외부 계정 문의 201/)).toBeInTheDocument()
  expect(screen.getByText('1페이지 · 전체 125건')).toBeInTheDocument()
  expect(fetch.mock.calls.filter(([url])=>String(url).includes('/service/admin/tickets/page?'))).toHaveLength(1)
  await userEvent.click(screen.getByRole('button',{name:'새로고침'}))
  await waitFor(()=>expect(fetch.mock.calls.filter(([url])=>String(url).includes('/service/admin/tickets/page?'))).toHaveLength(2))
  await userEvent.click(screen.getByRole('button',{name:'다음'}))
  expect(await screen.findByText(/외부 계정 문의 101/)).toBeInTheDocument()
  expect(screen.getByText('2페이지 · 전체 125건')).toBeInTheDocument()
  expect(fetch.mock.calls.filter(([url])=>String(url).includes('/service/admin/tickets/page?')).length).toBe(3)
})
