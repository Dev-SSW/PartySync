import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from '../../api/client'
import { Feedback, Loading } from '../../components/Feedback'
import { useGroupSession } from '../member/Auth'
import { addDays, seoulToday } from '../../utils/schedule'

type Response = 'ATTENDING' | 'DECLINED' | 'UNDECIDED'
type Person = {memberId:number; nickname:string; response:Response; source:'SCHEDULE'|'MANUAL'|'NONE'}
type Today = {date:string; members:Person[]}
const options = [
  {response:'ATTENDING',label:'참석',className:'attending'},
  {response:'DECLINED',label:'불참',className:'declined'},
  {response:'UNDECIDED',label:'미정',className:'undecided'},
] as const

export function DailyAttendance() {
  const { session, key, me } = useGroupSession()
  const client=useQueryClient()
  const [date,setDate]=useState(seoulToday)
  const path='/groups/'+session!.groupId+'/attendance/today'
  const queryKey=[...key,'attendance','today',date]
  const query=useQuery({queryKey,queryFn:()=>request<Today>(path,{auth:session!}),staleTime:0,refetchOnWindowFocus:'always'})
  const update=useMutation({
    mutationFn:(response:Response)=>request<Today>(path,{auth:session!,method:'PUT',body:{date:query.data!.date,response}}),
    onSuccess:data=>{client.setQueryData([...key,'attendance','today',data.date],data)},
    onError:()=>{void client.invalidateQueries({queryKey:[...key,'attendance']})},
  })
  useEffect(()=>{
    let timer:number
    const sync=()=>{
      window.clearTimeout(timer)
      const current=seoulToday()
      setDate(current)
      const midnight=Date.parse(addDays(current,1)+'T00:00:00+09:00')
      timer=window.setTimeout(sync,Math.max(100,midnight-Date.now()+100))
    }
    sync()
    window.addEventListener('focus',sync)
    document.addEventListener('visibilitychange',sync)
    return ()=>{window.clearTimeout(timer);window.removeEventListener('focus',sync);document.removeEventListener('visibilitychange',sync)}
  },[])
  const valid=query.data?.date===date && Array.isArray(query.data.members)
  const members=valid?query.data!.members:[]
  const mine=members.find(p=>p.memberId===me.data?.memberId)
  return <section className="card daily-attendance">
    <h2>오늘 참석 현황</h2>
    {query.isPending?<Loading/>:query.error?<Feedback error={query.error} retry={()=>void query.refetch()}/>:valid?<div className="daily-attendance-content">
      <div className="daily-attendance-counts">
        {options.map(option=>{
          const people=members.filter(p=>p.response===option.response)
          return <div key={option.response} className={'daily-attendance-count '+option.className}>
            <h3>{option.label} <strong>{people.length}명</strong></h3>
            {people.length>0 ? <ul className="daily-attendance-names">
              {people.map(person=><li key={person.memberId}>{person.nickname}</li>)}
            </ul> : <p>없음</p>}
          </div>
        })}
      </div>
      <div className="daily-attendance-mine"><h3>내 참석 상태</h3>{mine?.source==='SCHEDULE'?<p className="muted small-text">등록된 일정이 자동으로 반영되었습니다.</p>:mine&&
        <div className="daily-attendance-actions" role="group" aria-label="오늘 내 참석 여부">
          {options.map(option=><button key={option.response} type="button" className={option.className}
            disabled={update.isPending||query.data!.date!==date}
            aria-pressed={mine.source==='MANUAL'&&mine.response===option.response}
            onClick={()=>update.mutate(option.response)}>{option.label}</button>)}
        </div>}</div>
      {update.error&&<Feedback error={update.error}/>}
    </div>:<p className="muted small-text">오늘 참석 현황을 불러오지 못했습니다.</p>}
  </section>
}
