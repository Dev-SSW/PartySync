import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { Weekly } from '../pages/Weekly'
import { addDays, monday, seoulToday } from '../utils/schedule'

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
 const router=createMemoryRouter([{path:'/',element:<Weekly/>}])
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 await userEvent.click(await screen.findByRole('button',{name:'주간 일정 설정'}))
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


it('날짜별 부분 저장 실패 후 재시도와 재조회가 30분 자료와 반복 원본을 보존한다',async()=>{
 const start=monday(seoulToday()),wed=addDays(start,2)
 const repeating={slots:[{dayOfWeek:'TUESDAY',startMinute:1110,endMinute:1140}]}
 const saved=new Map<string,{startMinute:number;endMinute:number}[]>([
  [start,[{startMinute:1110,endMinute:1140}]],
 ])
 const writes:{date:string;slots:{startMinute:number;endMinute:number}[]}[]=[]
 let failWednesday=true
 const fetch=vi.fn(async(url:string,options:RequestInit={})=>{
  if(url.includes('/weekly-availability'))return new Response(JSON.stringify(repeating),{status:200})
  if(url.includes('/availability-overrides')){
   const date=new URL(url,'https://test.invalid').pathname.split('/').at(-1)!
   if(options.method==='PUT'){
    const {slots}=JSON.parse(options.body as string) as {slots:{startMinute:number;endMinute:number}[]}
    writes.push({date,slots})
    if(date===wed&&failWednesday){failWednesday=false;return new Response(JSON.stringify({code:'INTERNAL_ERROR'}),{status:503})}
    saved.set(date,slots)
    return new Response(JSON.stringify({date,slots}),{status:200})
   }
   return new Response(JSON.stringify([...saved].map(([date,slots])=>({date,slots}))),{status:200})
  }
  throw Error('Unexpected '+url)
 })
 vi.stubGlobal('fetch',fetch)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 const router=createMemoryRouter([{path:'/',element:<Weekly/>}])
 render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
 await userEvent.click(await screen.findByRole('button',{name:'주간 일정 설정'}))
 expect(await screen.findByRole('checkbox',{name:'월요일 18:00~19:00'})).toHaveAttribute('aria-checked','mixed')
 await userEvent.click(screen.getByRole('checkbox',{name:'월요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('checkbox',{name:'수요일 19:00~20:00'}))
 await userEvent.click(screen.getByRole('button',{name:'주간 일정 저장'}))
 await screen.findByRole('alert')
 expect(screen.getByRole('checkbox',{name:'수요일 19:00~20:00'})).toHaveAttribute('aria-checked','true')
 await userEvent.click(screen.getByRole('button',{name:'주간 일정 저장'}))
 await screen.findByText('선택한 주의 변경사항이 저장되었습니다.')
 expect(writes.filter(v=>v.date===start)).toHaveLength(2)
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
