import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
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
 render(<QueryClientProvider client={client}><MemoryRouter>
   <RecruitmentCreateModal selectedDate="2030-01-01" onClose={onClose}/>
 </MemoryRouter></QueryClientProvider>)
 const dialog=await screen.findByRole('dialog',{name:'1월 1일 모임 투표'})
 expect(await within(dialog).findByText('1월 1일 모임')).toBeInTheDocument()
 expect(fetch.mock.calls.some(([url])=>url.includes('date=2030-01-01'))).toBe(true)
 await userEvent.click(within(dialog).getByRole('button',{name:'새 모임 만들기'}))
 expect(within(dialog).getByLabelText('모임 시작 시간 (한국시간)')).toHaveValue('19:00')
 expect(within(dialog).getByLabelText('응답 마감 기간 (기본 7일)')).toHaveValue('7')
 expect(within(dialog)).toHaveTextContent('선택 날짜: 2030-01-01')
 await userEvent.click(within(dialog).getByRole('button',{name:'취소'}))
 expect(onClose).not.toHaveBeenCalled()
 expect(within(dialog).getByRole('button',{name:'이 날짜 모임'})).toBeInTheDocument()
})

it('날짜 상세의 일정 수정과 모임 투표 버튼은 나란히 존재하고 독립적으로 활성화된다',async()=>{
 const onRecruitment=vi.fn(),onSave=vi.fn()
 render(<DayAvailabilityPanel date="2030-01-01" names={new Map()} memberId={1}
   selectedHours={[]} busy={false} summary={{count:0,total:1,hour:18}}
   onToggle={vi.fn()} onSave={onSave} onRecruitment={onRecruitment}/>)
 const panel=screen.getByRole('region',{name:'날짜 상세'})
 expect(within(panel).getByRole('button',{name:'이 날짜 내 일정 수정'})).toBeDisabled()
 const vote=within(panel).getByRole('button',{name:'모임 투표'})
 expect(vote).toBeEnabled()
 await userEvent.click(vote)
 expect(onRecruitment).toHaveBeenCalledOnce()
 expect(onSave).not.toHaveBeenCalled()
})
