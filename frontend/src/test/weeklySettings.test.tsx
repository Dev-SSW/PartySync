import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { Weekly } from '../pages/Weekly'
import { addDays, sunday, seoulToday } from '../utils/schedule'

vi.mock('../features/member/Auth',()=>({useGroupSession:()=>({
 session:{groupId:1,token:'A'.repeat(43),revision:'week-review'},
 key:['group',1,'week-review'],
})}))

it('주간 일정 재조회 오류가 미저장 입력을 제거하지 않고 복구 후에도 유지한다',async()=>{
 let unavailable=false
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
  if(url.includes('/weekly-availability'))return new Response(JSON.stringify({slots:[]}),{status:200})
  if(url.includes('/availability-overrides'))return unavailable
   ? new Response(JSON.stringify({code:'INTERNAL_ERROR',message:'일시적 오류'}),{status:503})
   : new Response('[]',{status:200})
  throw Error('Unexpected '+url)
 }))
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const router=createMemoryRouter([{path:'/groups/1/schedule/weekly',element:<><UnsavedNavigationGuard/><Weekly/></>}],{initialEntries:['/groups/1/schedule/weekly']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 const cell=await screen.findByRole('checkbox',{name:'월요일 19:00~20:00'})
 await userEvent.click(cell)
 expect(cell).toHaveAttribute('aria-checked','true')
 unavailable=true
 await act(async()=>{await client.refetchQueries({queryKey:['group',1,'week-review','overrides']})})
 await screen.findByRole('alert')
 expect(screen.getByRole('checkbox',{name:'월요일 19:00~20:00'})).toHaveAttribute('aria-checked','true')
 expect(screen.getByRole('button',{name:'주간 일정 저장'})).toBeEnabled()
 unavailable=false
 await act(async()=>{await client.refetchQueries({queryKey:['group',1,'week-review','overrides']})})
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:'월요일 19:00~20:00'})).toHaveAttribute('aria-checked','true'))
})

it('반복 일정 충돌 시 초안을 유지하고 최신 버전을 확인한 뒤 저장한다', async () => {
 const writes: number[] = []
 let revision = 0
 vi.stubGlobal('fetch', vi.fn(async (_url: string, options: RequestInit = {}) => {
  if (options.method === 'PUT') {
   const payload = JSON.parse(options.body as string)
   writes.push(payload.revision)
   if (payload.revision !== revision) return new Response(JSON.stringify({code:'AVAILABILITY_EDIT_CONFLICT'}), { status: 409 })
   return Response.json({ slots: payload.slots, revision: ++revision })
  }
  return Response.json({ slots: [], revision })
 }))
 const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
 const router = createMemoryRouter([{ path: '/groups/1/schedule/weekly', element: <><UnsavedNavigationGuard/><Weekly/></> }], {
  initialEntries: ['/groups/1/schedule/weekly?mode=repeating'],
 })
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 const cell = await screen.findByRole('checkbox', { name: '월요일 19:00~20:00' })
 await userEvent.click(cell)
 revision = 1
 await userEvent.click(screen.getByRole('button', { name: '반복 일정 저장' }))
 await screen.findByRole('alert')
 expect(cell).toHaveAttribute('aria-checked', 'true')
 expect(screen.getByRole('button', { name: '반복 일정 저장' })).toBeDisabled()
 await userEvent.click(screen.getByRole('button', { name: '최신 반복 일정 확인 후 계속 편집' }))
 await waitFor(() => expect(screen.getByRole('button', { name: '반복 일정 저장' })).toBeEnabled())
 await userEvent.click(screen.getByRole('button', { name: '반복 일정 저장' }))
 await screen.findByText('반복 일정을 저장했어요. 그룹 시간표에도 반영됩니다.')
 expect(writes).toEqual([0, 1])
})


it('지난주 일정 가져오기는 저장 전에는 DB를 변경하지 않고 현재 주에만 반영한다',async()=>{
 const sundayNow=sunday(seoulToday()),lastSunday=addDays(sundayNow,-7),lastMonday=addDays(lastSunday,1)
 const original=[{date:lastMonday,slots:[{startMinute:1140,endMinute:1200}]}]
 const fetch=vi.fn(async(url:string,options:RequestInit={})=>{
  if(url.includes('/weekly-availability'))return new Response(JSON.stringify({slots:[]}),{status:200})
  if(url.includes('/availability-overrides')){
   if(options.method==='PUT')return new Response(JSON.stringify({
    date:url.split('/').at(-1),slots:JSON.parse(options.body as string).slots
   }),{status:200})
   const from=new URL(url,'https://test.invalid').searchParams.get('from')
   return new Response(JSON.stringify(from===lastSunday?original:[]),{status:200})
  }
  throw Error('Unexpected '+url)
 })
 vi.stubGlobal('fetch',fetch)
 const confirmation=vi.spyOn(window,'confirm').mockReturnValue(true)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const router=createMemoryRouter([{path:'/groups/1/schedule/weekly',element:<><UnsavedNavigationGuard/><Weekly/></>}],{initialEntries:['/groups/1/schedule/weekly']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 const hour=await screen.findByRole('checkbox',{name:'월요일 19:00~20:00'})
 expect(hour).toHaveAttribute('aria-checked','false')
 const actions=screen.getByRole('button',{name:'지난주 일정 가져오기'}).parentElement
 expect(actions).toHaveClass('schedule-week-import-actions')
 expect(actions?.querySelectorAll('button')).toHaveLength(2)
 expect(actions?.textContent).toContain('반복 일정 불러오기')
 expect(actions?.textContent).toContain('지난주 일정 가져오기')
 await userEvent.click(screen.getByRole('button',{name:'지난주 일정 가져오기'}))
 await waitFor(()=>expect(hour).toHaveAttribute('aria-checked','true'))
 expect(confirmation).toHaveBeenCalledOnce()
 expect(fetch.mock.calls.some(([,options])=>options?.method==='PUT')).toBe(false)
 await userEvent.click(screen.getByRole('button',{name:'주간 일정 저장'}))
 await waitFor(()=>expect(fetch.mock.calls.some(([,options])=>options?.method==='PUT')).toBe(true))
 confirmation.mockRestore()
})

it('날짜별 부분 저장 실패 후 재시도와 재조회가 30분 자료와 반복 원본을 보존한다',async()=>{
 const start=addDays(sunday(seoulToday()),1),wed=addDays(start,2),fri=addDays(start,4)
 const repeating={slots:[{dayOfWeek:'TUESDAY',startMinute:1110,endMinute:1140}]}
 const saved=new Map<string,{startMinute:number;endMinute:number}[]>([
  [start,[{startMinute:1110,endMinute:1140}]],
 ])
 const writes:{date:string;slots:{startMinute:number;endMinute:number}[]}[]=[]
 let failWednesday=true
 let release!: () => void
 const response = new Promise<void>(resolve => { release = resolve })
 const fetch=vi.fn(async(url:string,options:RequestInit={})=>{
  if(url.includes('/weekly-availability'))return new Response(JSON.stringify(repeating),{status:200})
  if(url.includes('/availability-overrides')){
   const date=new URL(url,'https://test.invalid').pathname.split('/').at(-1)!
   if(options.method==='PUT'){
    const {slots}=JSON.parse(options.body as string) as {slots:{startMinute:number;endMinute:number}[]}
    writes.push({date,slots})
    if(date===wed&&failWednesday){await response;failWednesday=false;return new Response(JSON.stringify({code:'INTERNAL_ERROR'}),{status:503})}
    saved.set(date,slots)
    return new Response(JSON.stringify({date,slots}),{status:200})
   }
   return new Response(JSON.stringify([...saved].map(([date,slots])=>({date,slots}))),{status:200})
  }
  throw Error('Unexpected '+url)
 })
 vi.stubGlobal('fetch',fetch)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const router=createMemoryRouter([{path:'/groups/1/schedule/weekly',element:<><UnsavedNavigationGuard/><Weekly/></>}],{initialEntries:['/groups/1/schedule/weekly']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 expect(await screen.findByRole('checkbox',{name:'월요일 18:00~19:00'})).toHaveAttribute('aria-checked','mixed')
 await userEvent.click(screen.getByRole('checkbox',{name:'월요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('checkbox',{name:'수요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('checkbox',{name:'금요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('button',{name:'주간 일정 저장'}))
 await waitFor(() => expect(writes.map(write => write.date)).toEqual([start, wed]))
 expect(screen.getByRole('button',{name:'다음 주'})).toBeDisabled()
 expect(screen.getByRole('button',{name:'이전 주'})).toBeDisabled()
 await act(async () => { release() })
 expect(await screen.findByRole('alert')).toHaveTextContent(`저장 완료 ${start}. 저장 실패 ${wed}. 저장 대기 ${fri}.`)
 expect(screen.getByRole('checkbox',{name:'수요일 19:00~20:00'})).toHaveAttribute('aria-checked','true')
 await waitFor(() => expect(screen.getByRole('button',{name:'주간 일정 저장'})).toBeEnabled())
 await userEvent.click(screen.getByRole('button',{name:'주간 일정 저장'}))
 await screen.findByText('선택한 주의 변경사항이 저장되었습니다.')
 expect(writes.map(write => write.date)).toEqual([start, wed, wed, fri])
 expect(saved.get(start)).toEqual([{startMinute:1110,endMinute:1200}])
 expect(saved.get(wed)).toEqual([{startMinute:1140,endMinute:1200}])
 expect(fetch.mock.calls.some(([url,options])=>url.includes('/weekly-availability')&&options?.method==='PUT')).toBe(false)
 await userEvent.click(screen.getByRole('button',{name:'다음 주'}))
 await screen.findByRole('button',{name:'반복 일정 불러오기'})
 await userEvent.click(screen.getByRole('button',{name:'이전 주'}))
 await waitFor(()=>expect(screen.getByRole('checkbox',{name:'수요일 19:00~20:00'})).toHaveAttribute('aria-checked','true'))
 expect(screen.getByRole('checkbox',{name:'월요일 18:00~19:00'})).toHaveAttribute('aria-checked','mixed')
 expect(screen.getByRole('checkbox',{name:'화요일 18:00~19:00'})).toHaveAttribute('aria-checked','mixed')
})

it('일요일부터 토요일까지 표시하며 반복 원본과 주간 예외 날짜를 정확히 연결한다',async()=>{
 const week=sunday(seoulToday()),saturday=addDays(week,6)
 const repeating={slots:[{dayOfWeek:'SUNDAY',startMinute:1080,endMinute:1140},
   {dayOfWeek:'SATURDAY',startMinute:1200,endMinute:1260}]}
 const fetch=vi.fn(async(url:string,options:RequestInit={})=>{
  if(url.includes('/weekly-availability'))return new Response(JSON.stringify(options.method==='PUT'?JSON.parse(options.body as string):repeating),{status:200})
  if(url.includes('/availability-overrides')){
   if(options.method==='PUT')return new Response(JSON.stringify({date:url.split('/').at(-1),slots:JSON.parse(options.body as string).slots}),{status:200})
   return new Response('[]',{status:200})
  }
  throw Error('Unexpected '+url)
 })
 vi.stubGlobal('fetch',fetch)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const router=createMemoryRouter([{path:'/groups/1/schedule/weekly',element:<><UnsavedNavigationGuard/><Weekly/></>}],{initialEntries:['/groups/1/schedule/weekly']})
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 const sun=await screen.findByRole('checkbox',{name:'일요일 18:00~19:00'})
 const headings=()=>Array.from(document.querySelectorAll('.grid-heading')).map(el=>el.textContent)
 expect(headings()).toEqual(Array.from({length:7},(_,i)=>addDays(week,i).slice(8)+' '+['일','월','화','수','목','금','토'][i]))
 expect(sun).toHaveAttribute('aria-checked','true')
 expect(screen.getByRole('checkbox',{name:'토요일 20:00~21:00'})).toHaveAttribute('aria-checked','true')
 expect(screen.getByRole('checkbox',{name:'월요일 18:00~19:00'})).toHaveAttribute('aria-checked','false')
 await userEvent.click(screen.getByRole('checkbox',{name:'일요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('checkbox',{name:'토요일 21:00~22:00'}))
 await userEvent.click(screen.getByRole('button',{name:'주간 일정 저장'}))
 await screen.findByText('선택한 주의 변경사항이 저장되었습니다.')
 const writes=fetch.mock.calls.filter(([url,opt])=>url.includes('/availability-overrides/')&&opt?.method==='PUT')
 expect(writes.map(([url])=>url.split('/').at(-1))).toEqual([week,saturday])
 expect(JSON.parse(writes[0][1]!.body as string).slots).toEqual([{startMinute:1080,endMinute:1200}])
 expect(JSON.parse(writes[1][1]!.body as string).slots).toEqual([{startMinute:1200,endMinute:1320}])
 await userEvent.click(screen.getByRole('link',{name:'반복 일정'}))
 const sundayCell=await screen.findByRole('checkbox',{name:'일요일 18:00~19:00'})
 expect(headings()).toEqual(['일','월','화','수','목','금','토'])
 expect(document.querySelector('.grid-heading:first-of-type .calendar-sunday') || document.querySelector('.grid-heading .calendar-sunday')).toHaveTextContent('일')
 expect(sundayCell).toHaveAttribute('aria-checked','true')
 await userEvent.click(screen.getByRole('checkbox',{name:'일요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('checkbox',{name:'토요일 21:00~22:00'}))
 await userEvent.click(screen.getByRole('button',{name:'반복 일정 저장'}))
 await screen.findByText('반복 일정을 저장했어요. 그룹 시간표에도 반영됩니다.')
 const write=fetch.mock.calls.find(([url,opt])=>url.includes('/weekly-availability')&&opt?.method==='PUT')!
 expect(JSON.parse(write[1]!.body as string).slots).toEqual([
  {dayOfWeek:'SATURDAY',startMinute:1200,endMinute:1320},
  {dayOfWeek:'SUNDAY',startMinute:1080,endMinute:1200}
 ])
})
