import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { RecruitmentList, RecruitmentDetail, RecruitmentForm, RecruitmentCreateModal } from '../features/recruitment/Recruitment'

const session={groupId:1,token:'A'.repeat(43),revision:'test',name:'Test Party'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({
    session, key:['group',1,'test'],
    me:{data:{memberId:10,role:'OWNER',nickname:'Owner'}},
  }),
}))
const base={recruitmentId:100,groupId:1,authorMemberId:10,authorNickname:'Owner',
  title:'토요일 저녁 게임',description:'함께 게임해요.',
  startsAt:'2030-01-01T10:00:00Z',responseDeadline:'2030-01-01T09:00:00Z',
  capacity:2,participatingCount:0,availableSeats:2,status:'OPEN',myResponse:null,
  participants:[],version:0,createdAt:'2026-12-06T09:00:00Z',updatedAt:'2026-12-06T09:00:00Z'}
function setup(path='/groups/1', full=false, scenario: {
  initialGetFails?: boolean; backgroundGetFails?: boolean; conflictOnEdit?: boolean; conflictOnVote?: boolean; instantDeadline?: string; pendingVote?: Promise<void>
} = {}) {
  let item={...base,closeReason:null as null | string,myResponse:null as null | string,status:full?'FULL':'OPEN',
    ...(scenario.instantDeadline?{recruitmentType:'INSTANT',authorMemberId:11,responseDeadline:scenario.instantDeadline}:{})}
  let lastKey=''
  let detailGets=0
  const second={...base,recruitmentId:101,title:'두 번째 모임'}
  const fetch=vi.fn(async (url:string,options:RequestInit={})=>{
    const u=new URL(url,'https://example.test'),p=u.pathname
    const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status})
    if(p==='/api/groups/1/members')return reply([
      {memberId:10,nickname:'Owner',role:'OWNER'},
      {memberId:11,nickname:'Guest1',role:'MEMBER'},
      {memberId:12,nickname:'Guest2',role:'MEMBER'},
      {memberId:13,nickname:'Guest3',role:'MEMBER'},
    ])
    if(p==='/api/groups/1/recruitments' && (!options.method || options.method==='GET'))
      return reply({content:[item],page:0,size:12,totalElements:1,hasNext:false})
    if(p==='/api/groups/1/recruitments' && options.method==='POST') {
      lastKey=(options.headers as Record<string,string>)['Idempotency-Key']
      const input=JSON.parse(options.body as string) as {title:string}
      item={...item,title:input.title}
      return reply(item,201)
    }
    if(p==='/api/groups/1/recruitments/100/my-response' && options?.method==='PUT') {
      await scenario.pendingVote
      if(scenario.conflictOnVote){item={...item,status:'CLOSED'};return reply({code:'RECRUITMENT_CLOSED'},409)}
      const selected=(JSON.parse(options.body as string) as {response:string}).response
      item={...item,myResponse:selected,participatingCount:selected==='PARTICIPATING'?1:0,
        availableSeats:selected==='PARTICIPATING'?1:2}
      return reply(item)
    }
    if(p==='/api/groups/1/recruitments/100' && options.method==='PATCH') {
      const payload=JSON.parse(options.body as string) as {version:number;title:string}
      if(scenario.conflictOnEdit) return reply({code:'VERSION_CONFLICT'},409)
      item={...item,title:payload.title,version:item.version+1}
      return reply(item)
    }
    if(p==='/api/groups/1/recruitments/100/confirm' && options.method==='POST') {
      item={...item,status:'CLOSED',closeReason:'CONFIRMED'}
      return reply(item)
    }
    if(p==='/api/groups/1/recruitments/100') {
      detailGets++
      if((detailGets===1 && scenario.initialGetFails) ||
        (detailGets>1 && scenario.backgroundGetFails))
        return reply({code:'TEMPORARY_UNAVAILABLE'},503)
      return reply(item)
    }
    if(p==='/api/groups/1/recruitments/101') return reply(second)
    if(p==='/api/groups/1/recruitments/calendar')
      return reply([{date:'2030-01-01',count:2,meetings:[item,second]}])
    throw new Error('Unexpected '+url)
  })
  vi.stubGlobal('fetch',fetch)
  vi.stubGlobal('crypto', {randomUUID:()=> '37573cb1-c805-4fb5-a142-9d790d5d0ec9'})
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const router=createMemoryRouter([
    {path:'/groups/:groupId',element:<><UnsavedNavigationGuard/><RecruitmentList/></>},
    {path:'/groups/:groupId/recruitments/new',element:<><UnsavedNavigationGuard/><RecruitmentForm/></>},
    {path:'/groups/:groupId/calendar',element:<><UnsavedNavigationGuard/><RecruitmentCreateModal selectedDate="2030-01-01" listOnly onClose={()=>{}}/></>},
    {path:'/groups/:groupId/recruitments/:id',element:<><UnsavedNavigationGuard/><RecruitmentDetail/></>},
    {path:'/groups/:groupId/recruitments/:id/edit',element:<><UnsavedNavigationGuard/><RecruitmentForm editing/></>}
  ],{initialEntries:[path]})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return {fetch,getLastKey:()=>lastKey,client,detailGets:()=>detailGets,
    changeRemote:(updates:Partial<typeof item>)=>{item={...item,...updates}}}
}

it('모임 응답 대기 중 다른 모임을 선택해도 선택한 모임의 캐시를 바꾸지 않는다', async () => {
  let release!: () => void
  const pendingVote=new Promise<void>(resolve=>{release=resolve})
  const {client,fetch}=setup('/groups/1/calendar',false,{pendingVote})
  await userEvent.click(await screen.findByRole('button',{name:/토요일 저녁 게임/}))
  await userEvent.click(await screen.findByRole('button',{name:'참여'}))
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/100/my-response'))).toBe(true))
  await userEvent.click(screen.getByRole('button',{name:/두 번째 모임/}))
  await screen.findByRole('heading',{name:'두 번째 모임'})
  await act(async()=>{release()})
  const key=['group',1,'test','recruitments','detail']
  await waitFor(()=>expect(client.getQueryData([...key,100])).toMatchObject({myResponse:'PARTICIPATING'}))
  expect(client.getQueryData([...key,101])).toMatchObject({recruitmentId:101,myResponse:null})
  expect(screen.queryByText('응답이 저장되었습니다.')).not.toBeInTheDocument()
})

it('모임 목록에서 상세를 열고 가능 시간 설정 없이 참여할 수 있다',async()=>{
  const {fetch}=setup()
  await screen.findByText('토요일 저녁 게임')
  await userEvent.click(screen.getByRole('link',{name:/토요일 저녁 게임/}))
  await screen.findByRole('heading',{name:'참여 여부 선택'})
  await userEvent.click(screen.getByRole('button',{name:'참여'}))
  await waitFor(()=>expect(screen.getByRole('button',{name:'참여 (선택됨)'})).toHaveAttribute('aria-pressed','true'))
  expect(fetch.mock.calls.some(([url,options])=>url.includes('/my-response') && options?.method==='PUT')).toBe(true)
})

it('정원에 미달한 모임을 별도 버튼으로 확정하고 응답을 마감한다',async()=>{
  const {fetch}=setup('/groups/1/recruitments/100')
  const prompt=vi.spyOn(window,'confirm').mockReturnValue(true)
  try {
    expect(await screen.findByRole('button',{name:'투표 마감'})).toHaveClass('primary')
    expect(screen.getByRole('button',{name:'모임 확정'})).toHaveClass('primary')
    expect(screen.getByRole('link',{name:'모임 수정'})).not.toHaveClass('primary')
    expect(screen.getByRole('button',{name:'모임 삭제'})).toHaveClass('danger')
    await userEvent.click(screen.getByRole('button',{name:'모임 확정'}))
    expect(await screen.findByText('모임 확정')).toHaveClass('recruitment-status--full')
    expect(screen.queryByRole('button',{name:'참여'})).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(([url,options])=>url.endsWith('/confirm') && options?.method==='POST')).toBe(true)
  } finally { prompt.mockRestore() }
})

it('모임 생성 폼은 파티 인원 수를 기본 정원으로 적용하고 직접 입력을 보존한다',async()=>{
  setup('/groups/1/recruitments/new')
  const capacity=screen.getByRole('spinbutton',{name:/모집 정원/})
  await waitFor(()=>expect(capacity).toHaveValue(4))
  await userEvent.clear(capacity)
  await userEvent.type(capacity,'2')
  expect(capacity).toHaveValue(2)
})

async function chooseStart(date: string) {
  await screen.findByRole('button', {name:'이전 달'})
  if (!screen.queryByRole('button', {name:date})) await userEvent.click(screen.getByRole('button', {name:'다음 달'}))
  await userEvent.click(screen.getByRole('button', {name:date}))
}
const seoulDay = (days: number) => new Date(Date.now()+days*86_400_000).toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'})

it('모임 생성은 명시적 요청 키를 사용하고 시작·마감 시각을 UTC ISO로 전송한다',async()=>{
  const {fetch,getLastKey}=setup('/groups/1/recruitments/new')
  fireEvent.change(screen.getByRole('textbox',{name:'모임 제목'}),{target:{value:'신규 모임'}})
  const day = seoulDay(2)
  await chooseStart(day)
  expect(screen.getByLabelText('시')).toHaveValue('19')
  await userEvent.click(screen.getByRole('button',{name:'모임 모집 시작'}))
  await screen.findByRole('heading',{name:'신규 모임'})
  expect(getLastKey()).toBe('37573cb1-c805-4fb5-a142-9d790d5d0ec9')
  const sent=fetch.mock.calls.find(([,options])=>options?.method==='POST')
  expect(sent).toBeDefined()
  const input=JSON.parse(sent![1]?.body as string) as {startsAt:string,responseDeadline:string}
  expect(input.startsAt).toBe(day + 'T10:00:00.000Z')
  expect(new Date(input.responseDeadline).getTime()).toBeLessThan(new Date(input.startsAt).getTime())
  expect(new Date(input.responseDeadline).getTime()).toBeGreaterThan(Date.now())
})

it('정원 마감이면 새 참여를 차단하되 불참과 미정은 허용한다',async()=>{
  const {fetch}=setup('/groups/1/recruitments/100',true)
  await screen.findByRole('heading',{name:'참여 여부 선택'})
  expect(screen.getByRole('button',{name:'참여'})).toBeDisabled()
  expect(screen.getByRole('button',{name:'불참'})).toBeEnabled()
  expect(screen.getByRole('button',{name:'미정'})).toBeEnabled()
  expect(fetch).toHaveBeenCalled()
})

it('생성 응답 유실 후 시간이 지나도 같은 요청 키와 payload로 재시도한다',async()=>{
 const now=vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-07T10:00:00Z'))
 try {
  const attempts:{body:string;key:string}[]=[]
  vi.stubGlobal('fetch',vi.fn(async(_url:string,options:RequestInit={})=>{
   if (_url.endsWith('/members')) return new Response(JSON.stringify([
     { memberId:10,nickname:'Owner',role:'OWNER' },
   ]),{status:200})
   attempts.push({body:options.body as string,key:(options.headers as Record<string,string>)['Idempotency-Key']})
   if(attempts.length===1)return new Response(JSON.stringify({code:'INTERNAL_ERROR',message:'응답 유실'}),{status:503})
   return new Response(JSON.stringify({...base,recruitmentId:101}),{status:201})
  }))
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const onCreated=vi.fn()
  const router=createMemoryRouter([{path:'/',element:
    <><UnsavedNavigationGuard/><RecruitmentForm embedded initialDate="2030-01-01" onCreated={onCreated}/></> 
  }],{initialEntries:['/']})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  fireEvent.change(screen.getByRole('textbox',{name:'모임 제목'}),{target:{value:'재시도 모임'}})
  await userEvent.click(screen.getByRole('button',{name:'모임 모집 시작'}))
  await screen.findByRole('alert')
  now.mockReturnValue(Date.parse('2026-12-07T10:02:00Z'))
  await userEvent.click(screen.getByRole('button',{name:'모임 모집 시작'}))
  await waitFor(()=>expect(onCreated).toHaveBeenCalledWith(101))
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toEqual(attempts[0])
 } finally { now.mockRestore() }
})

it('모집 날짜와 5분 단위 시작 시각을 고르면 2시간 전으로 마감한다', async () => {
  setup('/groups/1/recruitments/new')
  const tomorrow = seoulDay(1)
  await chooseStart(tomorrow)
  await userEvent.selectOptions(screen.getByLabelText('오전/오후'), 'PM')
  await userEvent.selectOptions(screen.getByLabelText('시'), '21')
  await userEvent.selectOptions(screen.getByLabelText('분'), '35')
  expect(screen.queryByRole('option', {name:'36'})).not.toBeInTheDocument()
  expect(screen.getByText('마감 예정: ' + tomorrow + ' 19:35 (한국시간)')).toBeInTheDocument()
})

it('모임 시작과 응답 마감 선택을 2시간 기준으로 제한한다', async () => {
  const now=vi.spyOn(Date,'now').mockReturnValue(Date.parse('2026-12-07T03:00:00Z'))
  try {
    setup('/groups/1/recruitments/new')
    await chooseStart(seoulDay(0))
    expect(within(screen.getByLabelText('시')).queryByRole('option', {name:'3'})).not.toBeInTheDocument()
    expect(within(screen.getByLabelText('시')).getByRole('option', {name:'4'})).toBeInTheDocument()
    await chooseStart(seoulDay(10))
    const toggle = screen.getByRole('switch', {name:/투표 마감/})
    expect(toggle).not.toBeChecked()
    await userEvent.click(toggle)
    const calendar = within(screen.getAllByRole('group', {name:'날짜 달력'})[1])
    expect(await calendar.findByRole('button', {name:seoulDay(8)})).toBeDisabled()
    expect(calendar.getByRole('button', {name:seoulDay(7)})).toBeEnabled()
    await userEvent.click(calendar.getByRole('button', {name:seoulDay(0)}))
    const deadlineHour = screen.getAllByLabelText('시')[1]
    expect(within(deadlineHour).queryByRole('option', {name:'1'})).not.toBeInTheDocument()
    expect(within(deadlineHour).getByRole('option', {name:'2'})).toBeInTheDocument()
    await userEvent.click(calendar.getByRole('button', {name:seoulDay(7)}))
    await userEvent.click(toggle)
    expect(screen.getByText('마감 예정: ' + seoulDay(3) + ' 12:00 (한국시간)')).toBeInTheDocument()
  } finally { now.mockRestore() }
})

it('모임 시작을 앞당기면 범위를 벗어난 마감 시각을 함께 앞당긴다',async()=>{
  const now=vi.spyOn(Date,'now').mockReturnValue(Date.parse('2029-12-31T00:00:00Z'))
  try {
    setup('/groups/1/recruitments/100/edit')
    await screen.findByText('마감 예정: 2030-01-01 18:00 (한국시간)')
    await userEvent.selectOptions(screen.getByLabelText('시'), '17')
    expect(screen.getByText('마감 예정: 2030-01-01 15:00 (한국시간)')).toBeInTheDocument()
  } finally { now.mockRestore() }
})

it('모임 수정 중 다른 파티원의 응답 재조회가 제목 초안을 유지하고 저장 기준 버전을 바꾸지 않는다',async()=>{
  const {fetch,client,changeRemote}=setup('/groups/1/recruitments/100/edit')
  const title=await screen.findByRole('textbox',{name:/모임 제목/})
  await userEvent.clear(title)
  await userEvent.type(title,'내가 입력한 제목')
  changeRemote({title:'서버에서 변경된 제목',participatingCount:1,availableSeats:1,version:1})
  await act(async()=>{await client.invalidateQueries({queryKey:['group',1,'test','recruitments','detail',100]})})
  expect(screen.getByRole('textbox',{name:/모임 제목/})).toHaveValue('내가 입력한 제목')
  await userEvent.click(screen.getByRole('button',{name:'수정 저장'}))
  await waitFor(()=>expect(fetch.mock.calls.some(([,options])=>options?.method==='PATCH')).toBe(true))
  const sent=fetch.mock.calls.find(([,options])=>options?.method==='PATCH')
  const payload=JSON.parse(sent![1]?.body as string) as {version:number;title:string}
  expect(payload.version).toBe(0)
  expect(payload.title).toBe('내가 입력한 제목')
})

it('모임 수정 최초 상세 GET 503 오류는 로딩 대신 재시도를 제공하고 성공 시 편집을 시작한다',async()=>{
  const {detailGets}=setup('/groups/1/recruitments/100/edit',false,{initialGetFails:true})
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByRole('status',{name:/불러오는/})).not.toBeInTheDocument()
  expect(screen.queryByRole('textbox',{name:/모임 제목/})).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button',{name:'다시 시도'}))
  expect(await screen.findByRole('textbox',{name:/모임 제목/})).toHaveValue('토요일 저녁 게임')
  expect(detailGets()).toBe(2)
})

it('모임 수정 중 배경 재조회 503은 작성값을 지우거나 폼을 가리지 않는다',async()=>{
  const {client}=setup('/groups/1/recruitments/100/edit',false,{backgroundGetFails:true})
  const title=await screen.findByRole('textbox',{name:/모임 제목/})
  await userEvent.clear(title)
  await userEvent.type(title,'보존해야 할 임시 제목')
  await act(async()=>{await client.invalidateQueries({queryKey:['group',1,'test','recruitments','detail',100]})})
  expect(screen.getByRole('textbox',{name:/모임 제목/})).toHaveValue('보존해야 할 임시 제목')
  expect(screen.getByRole('button',{name:'수정 저장'})).toBeEnabled()
  expect(await screen.findByRole('alert')).toBeInTheDocument()
})

it('모임 수정 중 충돌 409를 받아도 작성 내용이 유지되고 원래 편집 버전이 전송된다',async()=>{
  const {fetch}=setup('/groups/1/recruitments/100/edit',false,{conflictOnEdit:true})
  const title=await screen.findByRole('textbox',{name:/모임 제목/})
  await userEvent.clear(title)
  await userEvent.type(title,'충돌 후에도 지킬 제목')
  await userEvent.click(screen.getByRole('button',{name:'수정 저장'}))
  await screen.findByRole('alert')
  expect(screen.getByRole('textbox',{name:/모임 제목/})).toHaveValue('충돌 후에도 지킬 제목')
  const patch=fetch.mock.calls.find(([,options])=>options?.method==='PATCH')
  expect(patch).toBeDefined()
  const input=JSON.parse(patch![1]?.body as string) as {version:number;title:string}
  expect(input).toMatchObject({version:0,title:'충돌 후에도 지킬 제목'})
  expect(screen.getByRole('button',{name:'수정 저장'})).toBeEnabled()
})


it('즉석 모집 상세는 화면을 유지한 채 마감 시 최종 결과로 갱신한다',async()=>{
  const {changeRemote,detailGets}=setup('/groups/1/recruitments/100',false,
    {instantDeadline:new Date(Date.now()+1200).toISOString()})
  await screen.findByRole('heading',{name:'참여 여부 선택'})
  changeRemote({status:'CLOSED'})
  await screen.findByText('응답 기간이 종료됐습니다.',{}, {timeout:7000})
  expect(screen.queryByRole('button',{name:'참여'})).not.toBeInTheDocument()
  expect(detailGets()).toBeGreaterThan(1)
})

it('즉석 모집 응답이 409로 거절되면 상세를 즉시 다시 조회한다',async()=>{
  const {detailGets}=setup('/groups/1/recruitments/100',false,
    {instantDeadline:new Date(Date.now()+60000).toISOString(),conflictOnVote:true})
  await userEvent.click(await screen.findByRole('button',{name:'참여'}))
  await screen.findByText('응답 기간이 종료됐습니다.')
  expect(screen.queryByRole('button',{name:'참여'})).not.toBeInTheDocument()
  expect(detailGets()).toBeGreaterThan(1)
})
