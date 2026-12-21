import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { RecruitmentCreateModal } from '../features/recruitment/Recruitment'
import { DayAvailabilityPanel } from '../features/availability/DayAvailabilityPanel'

const session = { groupId: 1, token: 'A'.repeat(43), revision:'modal-review', name:'Test Party' }
vi.mock('../features/member/Auth',()=>({
 useGroupSession:()=>({
   session, key:['group',1,'modal-review'],
   me:{data:{memberId:10,role:'OWNER',nickname:'Host'}},
 }),
}))
const sample={
 recruitmentId:91,groupId:1,authorMemberId:10,authorNickname:'Host',title:'1월 1일 모임',
 description:'',startsAt:'2030-01-01T10:00:00Z',responseDeadline:'2030-01-01T09:00:00Z',
 capacity:5,participatingCount:2,availableSeats:3,status:'OPEN',myResponse:null,participants:[],
 version:0,createdAt:'2026-12-06T00:00:00Z',updatedAt:'2026-12-06T00:00:00Z',
}
it('캘린더 날짜 모임 투표 모달은 해당 날짜의 목록과 날짜가 채워진 생성 폼을 제공한다',async()=>{
 const fetch=vi.fn(async (url:string)=>{
   const parsed=new URL(url,'https://example.test')
   if(parsed.pathname==='/api/groups/1/recruitments' && parsed.searchParams.get('date')==='2030-01-01')
     return new Response(JSON.stringify({content:[sample],page:0,size:12,totalElements:1,hasNext:false}),{status:200})
   throw new Error('Unexpected '+url)
 })
 vi.stubGlobal('fetch',fetch)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const onClose=vi.fn()
 const router=createMemoryRouter([{path:'/',element:<><UnsavedNavigationGuard/><RecruitmentCreateModal selectedDate="2030-01-01" onClose={onClose}/></>}],{initialEntries:['/']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
 expect(await within(dialog).findByText('1월 1일 모임')).toBeInTheDocument()
 expect(fetch.mock.calls.some(([url])=>url.includes('date=2030-01-01'))).toBe(true)
 await userEvent.click(within(dialog).getByRole('button',{name:'새 모임 만들기'}))
 expect(within(dialog).getByLabelText('시')).toHaveValue('19')
 expect(within(dialog).getByRole('button',{name:'응답 마감'})).toHaveAttribute('aria-expanded','false')
 expect(within(dialog).getByText('2030-01-01')).toBeInTheDocument()
 expect(dialog).toHaveTextContent('모임 시작: 2030-01-01 19:00')
 await userEvent.click(within(dialog).getByRole('button',{name:'취소'}))
 expect(onClose).not.toHaveBeenCalled()
 expect(within(dialog).getByRole('button',{name:'이 날짜 모임'})).toBeInTheDocument()
})

it('날짜 상세의 일정 수정과 모임 투표 버튼은 나란히 존재하고 독립적으로 활성화된다',async()=>{
 const onRecruitment=vi.fn(),onSave=vi.fn()
 render(<DayAvailabilityPanel date="2030-01-01" names={new Map()} memberId={1}
   selectedHours={[20]} meetingCount={1} busy={false}
   onToggle={vi.fn()} onSave={onSave} onRecruitment={onRecruitment}/>)
 const panel=screen.getByRole('region',{name:'날짜 상세'})
 expect(within(panel).getByRole('button',{name:'이 날짜 내 일정 수정'})).toBeEnabled()
 const vote=within(panel).getByRole('button',{name:'모임 투표'})
 expect(vote).toBeEnabled()
 await userEvent.click(vote)
 expect(onRecruitment).toHaveBeenCalledOnce()
 expect(onSave).not.toHaveBeenCalled()
})

it.each([
 {status:'FULL',closeReason:null},
 {status:'OPEN',closeReason:null},
 {status:'CLOSED',closeReason:'MANUAL'},
 {status:'CLOSED',closeReason:'DEADLINE'},
])('날짜 모임 상태 $status/$closeReason 에서 목록과 응답·결과를 보존한다',async state=>{
 const item={...sample,...state,myResponse:null,responseCounts:{PARTICIPATING:2,DECLINED:1,UNDECIDED:3},
  responseMembers:{
   PARTICIPATING:[{memberId:10,nickname:'Host'},{memberId:20,nickname:'Guest1'}],
   DECLINED:[{memberId:30,nickname:'Guest2'}],
   UNDECIDED:[{memberId:40,nickname:'Guest3'},{memberId:50,nickname:'Guest4'},{memberId:60,nickname:'Guest5'}],
  }}
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>new Response(JSON.stringify(
  url.includes('/recruitments/91') ? item : {content:[item],page:0,size:12,totalElements:1,hasNext:false}
 ),{status:200})))
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const router=createMemoryRouter([{path:'/',element:<><UnsavedNavigationGuard/><RecruitmentCreateModal selectedDate="2030-01-01" onClose={vi.fn()}/></>}],{initialEntries:['/']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 await userEvent.click(await screen.findByRole('button',{name:/1월 1일 모임.*명/}))
 const detail=await screen.findByText('파티원 응답 현황')
 expect(detail).toBeInTheDocument()
 expect(screen.getByText('Guest2')).toBeInTheDocument()
 expect(screen.getByText('Guest3')).toBeInTheDocument()
 expect(screen.getByRole('complementary',{name:'선택 날짜 모임 목록'})).toBeInTheDocument()
 if(state.status==='CLOSED') {
  const result=screen.getByLabelText('모임 응답 현황')
  expect(result).toHaveTextContent('참여 · 2명')
  expect(result).toHaveTextContent('불참 · 1명')
  expect(result).toHaveTextContent('미정 · 3명')
  expect(screen.queryByRole('button',{name:'참여'})).not.toBeInTheDocument()
  expect(screen.getByText(state.closeReason==='MANUAL'?'수동 종료':'기간 마감', {selector:'.recruitment-detail-head .recruitment-status'})).toBeInTheDocument()
 } else {
  const join=screen.getByRole('button',{name:'참여'})
  if(state.status==='FULL'){
   expect(join).toBeDisabled()
   expect(screen.getByText('정원 충족', {selector:'.recruitment-detail-head .recruitment-status'})).toBeVisible()
   expect(screen.getByText('정원이 찼습니다. 빈자리가 생기면 참여할 수 있습니다.')).toBeVisible()
  }
  else expect(join).toBeEnabled()
  expect(screen.getByRole('button',{name:'불참'})).toBeEnabled()
  expect(screen.getByRole('button',{name:'미정'})).toBeEnabled()
 }
})

it('캘린더 모임 작성 모달은 미저장 입력이 있으면 뒤로 가기·닫기를 확인한다',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({content:[],page:0,size:12,totalElements:0,hasNext:false}),{status:200})))
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const onClose=vi.fn(),confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
 const router=createMemoryRouter([{path:'/',element:<><UnsavedNavigationGuard/><RecruitmentCreateModal selectedDate="2030-01-01" onClose={onClose}/></>}],{initialEntries:['/']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
 await userEvent.click(within(dialog).getByRole('button',{name:'새 모임 만들기'}))
 await userEvent.type(within(dialog).getByRole('textbox',{name:'모임 제목'}),'작성 중인 모임')
 await userEvent.click(within(dialog).getByRole('button',{name:'닫기'}))
 expect(confirm).toHaveBeenCalledWith(expect.stringContaining('모임 모집 내용'))
 expect(onClose).not.toHaveBeenCalled()
 expect(within(dialog).getByRole('textbox',{name:'모임 제목'})).toHaveValue('작성 중인 모임')
 confirm.mockReturnValue(true)
 await userEvent.click(within(dialog).getByRole('button',{name:'닫기'}))
 expect(onClose).toHaveBeenCalledOnce()
})
