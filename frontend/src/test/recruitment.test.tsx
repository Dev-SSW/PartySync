import { act, render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { RecruitmentList, RecruitmentDetail, RecruitmentForm } from '../features/recruitment/Recruitment'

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
  initialGetFails?: boolean; backgroundGetFails?: boolean; conflictOnEdit?: boolean; conflictOnVote?: boolean; instantDeadline?: string
} = {}) {
  let item={...base,myResponse:null as null | string,status:full?'FULL':'OPEN',
    ...(scenario.instantDeadline?{recruitmentType:'INSTANT',authorMemberId:11,responseDeadline:scenario.instantDeadline}:{})}
  let lastKey=''
  let detailGets=0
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
    if(p==='/api/groups/1/recruitments/100') {
      detailGets++
      if((detailGets===1 && scenario.initialGetFails) ||
        (detailGets>1 && scenario.backgroundGetFails))
        return reply({code:'TEMPORARY_UNAVAILABLE'},503)
      return reply(item)
    }
    throw new Error('Unexpected '+url)
  })
  vi.stubGlobal('fetch',fetch)
  vi.stubGlobal('crypto', {randomUUID:()=> '37573cb1-c805-4fb5-a142-9d790d5d0ec9'})
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const router=createMemoryRouter([
    {path:'/groups/:groupId',element:<><UnsavedNavigationGuard/><RecruitmentList/></>},
    {path:'/groups/:groupId/recruitments/new',element:<><UnsavedNavigationGuard/><RecruitmentForm/></>},
    {path:'/groups/:groupId/recruitments/:id',element:<><UnsavedNavigationGuard/><RecruitmentDetail/></>},
    {path:'/groups/:groupId/recruitments/:id/edit',element:<><UnsavedNavigationGuard/><RecruitmentForm editing/></>}
  ],{initialEntries:[path]})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return {fetch,getLastKey:()=>lastKey,client,detailGets:()=>detailGets,
    changeRemote:(updates:Partial<typeof item>)=>{item={...item,...updates}}}
}

it('모임 목록에서 상세를 열고 가능 시간 설정 없이 참여할 수 있다',async()=>{
  const {fetch}=setup()
  await screen.findByText('토요일 저녁 게임')
  await userEvent.click(screen.getByRole('link',{name:/토요일 저녁 게임/}))
  await screen.findByRole('heading',{name:'참여 여부 선택'})
  await userEvent.click(screen.getByRole('button',{name:'참여'}))
  await waitFor(()=>expect(screen.getByRole('button',{name:'참여 (선택됨)'})).toHaveAttribute('aria-pressed','true'))
  expect(fetch.mock.calls.some(([url,options])=>url.includes('/my-response') && options?.method==='PUT')).toBe(true)
})

it('모임 생성 폼은 파티 인원 수를 기본 정원으로 적용하고 직접 입력을 보존한다',async()=>{
  setup('/groups/1/recruitments/new')
  const capacity=screen.getByRole('spinbutton',{name:/모집 정원/})
  await waitFor(()=>expect(capacity).toHaveValue(4))
  await userEvent.clear(capacity)
  await userEvent.type(capacity,'2')
  expect(capacity).toHaveValue(2)
})

it('모임 생성은 명시적 요청 키를 사용하고 시작·마감 시각을 UTC ISO로 전송한다',async()=>{
  const {fetch,getLastKey}=setup('/groups/1/recruitments/new')
  fireEvent.change(screen.getByRole('textbox',{name:'모임 제목'}),{target:{value:'신규 모임'}})
  fireEvent.change(screen.getByLabelText('날짜'),{target:{value:'2030-01-01'}})
  expect(screen.getByLabelText('시간')).toHaveValue('19:00')
  expect(screen.getByRole('button',{name:'7일'})).toHaveAttribute('aria-pressed','true')
  await userEvent.click(screen.getByRole('button',{name:'모임 모집 시작'}))
  await screen.findByRole('heading',{name:'신규 모임'})
  expect(getLastKey()).toBe('37573cb1-c805-4fb5-a142-9d790d5d0ec9')
  const sent=fetch.mock.calls.find(([,options])=>options?.method==='POST')
  expect(sent).toBeDefined()
  const input=JSON.parse(sent![1]?.body as string) as {startsAt:string,responseDeadline:string}
  expect(input.startsAt).toBe('2030-01-01T10:00:00.000Z')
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

it('모집 달력과 시·분 선택으로 시작 시간을 지정하면 2시간 전으로 마감한다', async () => {
  setup('/groups/1/recruitments/new')
  const tomorrow = new Date(Date.now() + 86_400_000).toLocaleDateString('sv-SE', {timeZone:'Asia/Seoul'})
  await userEvent.click(screen.getByText('달력에서 날짜 선택'))
  let day = screen.queryByRole('button', {name:tomorrow})
  if (!day) {
    await userEvent.click(screen.getByRole('button', {name:'다음 달'}))
    day = screen.getByRole('button', {name:tomorrow})
  }
  await userEvent.click(day)
  expect(screen.getByLabelText('날짜')).toHaveValue(tomorrow)
  await userEvent.click(screen.getByText('시·분 직접 선택'))
  await userEvent.selectOptions(screen.getByRole('combobox', {name:'시'}), '21')
  await userEvent.selectOptions(screen.getByRole('combobox', {name:'분'}), '35')
  expect(screen.getByLabelText('시간')).toHaveValue('21:35')
  expect(screen.getByText('마감 예정: ' + tomorrow + ' 19:35 (한국시간)')).toBeInTheDocument()
})

it('응답 마감의 빠른 선택과 30일 이내 직접 날짜·시간 입력을 지원한다', async () => {
  setup('/groups/1/recruitments/new')
  expect(screen.getByRole('button', {name:'7일'})).toHaveAttribute('aria-pressed','true')
  await userEvent.click(screen.getByRole('button', {name:'14일'}))
  expect(screen.getByRole('button', {name:'14일'})).toHaveAttribute('aria-pressed','true')
  fireEvent.change(screen.getByLabelText('날짜'), {target:{value:'2030-01-01'}})
  await userEvent.click(screen.getByRole('button', {name:'직접 선택'}))
  expect(screen.getByRole('button', {name:'직접 선택'})).toHaveAttribute('aria-pressed','true')
  expect(screen.getAllByLabelText('날짜')).toHaveLength(2)
  const deadlineTimeBeforeChange=(screen.getAllByLabelText('시간')[1] as HTMLInputElement).value
  const withinThirtyDays=new Date(Date.now()+8*86_400_000).toLocaleDateString('sv-SE',{timeZone:'Asia/Seoul'})
  fireEvent.change(screen.getAllByLabelText('날짜')[1], {target:{value:withinThirtyDays}})
  expect(screen.getAllByLabelText('시간')[1]).toHaveValue(deadlineTimeBeforeChange)
  fireEvent.change(screen.getAllByLabelText('시간')[1], {target:{value:'20:00'}})
  expect(screen.getAllByLabelText('시간')[1]).toHaveValue('20:00')
  await userEvent.click(screen.getByRole('button', {name:'7일'}))
  expect(screen.getByRole('button', {name:'7일'})).toHaveAttribute('aria-pressed','true')
  expect(screen.getAllByLabelText('날짜')).toHaveLength(1)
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
