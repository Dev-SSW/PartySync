import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { CalendarDays, CalendarPlus, ChevronRight } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useGroupSession } from '../features/member/Auth'
import { PartyNotifications } from '../features/pwa/PartyNotifications'
import { recruitmentApi, type Recruitment, type RecruitmentResponse } from '../features/recruitment/api'
import { Feedback, Loading } from '../components/Feedback'
import { Dashboard } from './Dashboard'
import { pwaDetailOrigin } from '../features/pwa/navigation'
import { api } from '../api/client'
import { useEffect, useRef, useState } from 'react'
import { Modal } from '../components/Modal'
import { RecruitmentForm } from '../features/recruitment/Recruitment'
import { InstantRecruitment } from '../features/recruitment/InstantRecruitment'
import { DailyAttendance } from '../features/attendance/DailyAttendance'

export function PartyHomeEntry() {
  const {session}=useGroupSession()
  const [params] = useSearchParams()
  // Existing bookmarked and notification URLs must keep their original meaning.
  const location = useLocation()
  if (params.get('view') === 'recruitment') return <Dashboard />
  if (params.has('date') || params.has('meetingDate')) return <Navigate to={location.pathname + '/calendar' + location.search} replace state={location.state} />
  return <PartyHome key={session!.revision} />
}

function PartyHome() {
  const { session, key, me } = useGroupSession()
  const location = useLocation()
  const base = '/groups/' + session!.groupId
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const [creating,setCreating]=useState(false),[dirty,setDirty]=useState(false)
  const query = useQuery({ queryKey: [...key, 'recruitments', 'home'],
    queryFn: () => recruitmentApi.home(session!), staleTime:0,refetchOnWindowFocus:'always' })
  const deadlineTimers=useRef(new Map<string,number>())
  useEffect(()=>{
    for(const item of [...(query.data?.instant??[]),...(query.data?.ongoing??[])]){
      const deadline=Date.parse(item.responseDeadline)
      const delay=deadline-Date.now()+32000
      if(!Number.isFinite(delay)||delay<0||delay>2147483000)continue
      const timerKey=item.recruitmentId+':'+deadline
      if(deadlineTimers.current.has(timerKey))continue
      deadlineTimers.current.set(timerKey,window.setTimeout(()=>{
        deadlineTimers.current.delete(timerKey)
        void query.refetch()
      },delay))
    }
  },[query.data,query.refetch])
  useEffect(()=>{
    const timers=deadlineTimers.current
    return()=>{timers.forEach(timer=>window.clearTimeout(timer));timers.clear()}
  },[])
  const meetings = (query.data?.ongoing ?? []).slice(0, 2)
  const upcoming = (query.data?.upcoming ?? []).slice(0,2)
  function closeCreate(){
    if(dirty&&!window.confirm('작성 중인 모임 모집 내용이 저장되지 않았습니다. 이동할까요?'))return
    setDirty(false);setCreating(false)
  }
  const origin = { fromHome: true, partySyncPwaDetailOrigin: pwaDetailOrigin(location) }
  if (group.isPending) return <Loading />
  return <section className="page party-home-page">
    <div className="section-head"><h1>{group.data?.name || session!.name}</h1>
      <Link className="button" to={base + '/calendar'}><CalendarDays size={18} />가능 시간</Link></div>
    {group.error && <Feedback error={group.error} retry={() => void group.refetch()} />}
    <DailyAttendance/>
    <div className="party-home-middle">
    <InstantRecruitment items={query.data?.instant??[]} base={base} origin={origin} pending={query.isPending} error={query.error} retry={()=>void query.refetch()}/>
    {query.data?.monthlySuccess!==undefined&&<section className="card party-home-activity"><h2>이번 달 모임 활동</h2><p>모집 성사 <strong>{query.data.monthlySuccess}회</strong> <span className="muted">(실제 개최 횟수 아님)</span></p></section>}
    </div>
    <section className="card party-home-meetings">
      <div className="section-head party-home-meeting-heading"><h2>모임</h2>
        <div className="party-home-actions">
          <button className="button small primary" type="button" onClick={()=>setCreating(true)}><CalendarPlus size={16} />모임 투표</button>
          <Link className="button small" to={base + '?view=recruitment'}>전체 보기</Link>
        </div>
      </div>
      <div className="party-home-meeting-columns"><section><h3>진행 중인 모임 투표</h3>
      {query.isPending ? <Loading /> : query.error ? <Feedback error={query.error} retry={() => void query.refetch()} /> :
        meetings.length ? <ul className="party-home-meeting-list">{meetings.map(item=>
          <HomeMeeting key={item.recruitmentId} item={item} base={base} origin={origin} />)}</ul> :
          <p className="muted small-text">진행 중인 모임 투표가 없습니다.</p>}
      </section><section><h3>다가오는 모임</h3>
      {!query.isPending&&!query.error&&(upcoming.length?<ul className="party-home-meeting-list">{upcoming.map(item=>
        <HomeMeeting key={item.recruitmentId} item={item} base={base} origin={origin}/>)}</ul>:
        <p className="muted small-text">다가오는 모임이 없습니다.</p>)}
      </section></div>
    </section>
    {creating&&<Modal title="모임 투표 만들기" className="recruitment-date-modal" onClose={closeCreate}>
      <RecruitmentForm embedded onDraftChange={setDirty} onClose={closeCreate} onCreated={()=>{setDirty(false);setCreating(false)}}/>
    </Modal>}
    {me.data && <PartyNotifications key={me.data.memberId} memberId={me.data.memberId} promptOnly />}
  </section>
}


function HomeMeeting({item,base,origin}: {item:Recruitment;base:string;origin:unknown}) {
  const {session,key}=useGroupSession(),client=useQueryClient()
  const vote=useMutation({mutationFn:(response:RecruitmentResponse)=>recruitmentApi.vote(session!,item.recruitmentId,response),
    onSuccess:()=>void client.invalidateQueries({queryKey:[...key,'recruitments']}),
    onError:()=>void client.invalidateQueries({queryKey:[...key,'recruitments']})})
  return <li><Link to={base+'/recruitments/'+item.recruitmentId} state={origin}>
    <div><strong>{item.title}</strong><span className="muted small-text">{new Date(item.startsAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}</span></div>
    <span className="home-meeting-count">{item.participatingCount}/{item.capacity}명<progress aria-label="참여 정원" max={item.capacity} value={item.participatingCount}/></span><ChevronRight size={16}/>
  </Link>
  {item.status!=='CLOSED'&&<div className="daily-attendance-actions home-meeting-vote" role="group" aria-label={item.title+' 응답'}>
    {([{value:'PARTICIPATING',label:'참여',style:'attending'},{value:'DECLINED',label:'불참',style:'declined'},{value:'UNDECIDED',label:'미정',style:'undecided'}] as const).map(option=>
      <button key={option.value} type="button" className={option.style} aria-pressed={item.myResponse===option.value}
        disabled={vote.isPending||(option.value==='PARTICIPATING'&&item.status==='FULL'&&item.myResponse!=='PARTICIPATING')}
        onClick={()=>vote.mutate(option.value)}>{option.label}</button>)}
  </div>}
  {vote.error&&<Feedback error={vote.error}/>}
  </li>
}
