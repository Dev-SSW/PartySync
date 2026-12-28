import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { House, CalendarPlus, ChevronRight, List } from 'lucide-react'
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
import { deadlineRemaining, useDeadlineClock } from '../hooks/useDeadlineClock'
import { RecruitmentProgress } from '../features/recruitment/RecruitmentProgress'
import { RecruitmentStatus } from '../features/recruitment/RecruitmentStatus'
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
  const now = useDeadlineClock()
  const { session, key, me } = useGroupSession()
  const location = useLocation()
  const base = '/groups/' + session!.groupId
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const [creating,setCreating]=useState(false),[dirty,setDirty]=useState(false)
  const query = useQuery({ queryKey: [...key, 'recruitments', 'home'],
    queryFn: () => recruitmentApi.home(session!), staleTime:0,refetchOnWindowFocus:'always' })
  const { data: home, dataUpdatedAt, refetch: refetchHome } = query
  const serverSample=Date.parse(home?.serverTime ?? '')
  const serverOffset=Number.isFinite(serverSample) ? serverSample-dataUpdatedAt : 0
  const deadlineTimers=useRef(new Map<string,number>())
  useEffect(()=>{
    for(const item of [...(home?.instant??[]),...(home?.ongoing??[])]){
      const deadline=Date.parse(item.responseDeadline)
      const delay=deadline-Date.now()+32000
      if(!Number.isFinite(delay)||delay<0||delay>2147483000)continue
      const timerKey=item.recruitmentId+':'+deadline
      if(deadlineTimers.current.has(timerKey))continue
      deadlineTimers.current.set(timerKey,window.setTimeout(()=>{
        deadlineTimers.current.delete(timerKey)
        void refetchHome()
      },delay))
    }
  },[home,refetchHome])
  useEffect(()=>{
    const timers=deadlineTimers.current
    return()=>{timers.forEach(timer=>window.clearTimeout(timer));timers.clear()}
  },[])
  useEffect(()=>{
    const serverNow=Date.now()+serverOffset
    const nextStart=Math.min(...(home?.upcoming??[]).map(item=>Date.parse(item.startsAt))
      .filter(start=>Number.isFinite(start)&&start>serverNow))
    if(!Number.isFinite(nextStart))return
    const timer=window.setTimeout(()=>void refetchHome(),Math.min(nextStart-serverNow+1,2147483000))
    return()=>window.clearTimeout(timer)
  },[home,serverOffset,refetchHome])
  const meetings = (query.data?.ongoing ?? []).slice(0, 2)
  const upcoming = (home?.upcoming ?? []).filter(item=>Date.parse(item.startsAt)>now+serverOffset).slice(0,2)
  function closeCreate(){
    if(dirty&&!window.confirm('작성 중인 모임 모집 내용이 저장되지 않았습니다. 이동할까요?'))return
    setDirty(false);setCreating(false)
  }
  const origin = { fromHome: true, partySyncPwaDetailOrigin: pwaDetailOrigin(location) }
  if (group.isPending) return <Loading />
  return <section className="page party-home-page">
    <header className="party-home-header">
      <div><h1><House size={26} aria-hidden="true"/>{group.data?.name || session!.name}</h1><p className="muted">참석 현황과 모임을 확인하세요.</p></div>
      <div className="party-home-actions">
        <button className="button primary" type="button" onClick={()=>setCreating(true)}><CalendarPlus size={18} />모임 투표</button>
        <Link className="button" to={base + '?view=recruitment'}><List size={18} />전체 모임</Link>
      </div>
    </header>
    {group.error && <Feedback error={group.error} retry={() => void group.refetch()} />}
    <DailyAttendance/>
    <InstantRecruitment items={query.data?.instant??[]} base={base} origin={origin} pending={query.isPending} error={query.error} retry={()=>void refetchHome()}/>
    <section className="card party-home-meetings" aria-labelledby="party-home-meetings">
      <h2 id="party-home-meetings">모임</h2>
      {query.isPending ? <Loading /> : query.error ? <Feedback error={query.error} retry={() => void refetchHome()} /> :
        meetings.length ? <ul className="party-home-meeting-list">{meetings.map(item=>
          <HomeMeeting key={item.recruitmentId} item={item} base={base} origin={origin} now={now} />)}</ul> :
          <p className="muted small-text">진행 중인 모임 투표가 없습니다.</p>}
    </section>
    <section className="card party-home-meetings" aria-labelledby="party-home-upcoming">
      <h2 id="party-home-upcoming">다가오는 모임</h2>
      {!query.isPending&&!query.error&&(upcoming.length?<ul className="party-home-meeting-list">{upcoming.map(item=>
        <HomeMeeting key={item.recruitmentId} item={item} base={base} origin={origin} now={now}/>)}</ul>:
        <p className="muted small-text">다가오는 모임이 없습니다.</p>)}
    </section>
    {home?.monthlySuccess!==undefined && <p className="party-home-activity muted small-text">
      이번 달 모집 성사 <strong>{home.monthlySuccess}회</strong> (실제 개최 횟수 아님)
    </p>}
    {creating&&<Modal title="모임 투표 만들기" className="recruitment-date-modal recruitment-create-modal" onClose={closeCreate}>
      <RecruitmentForm embedded onDraftChange={setDirty} onClose={closeCreate} onCreated={()=>{setDirty(false);setCreating(false)}}/>
    </Modal>}
    {me.data && <PartyNotifications key={me.data.memberId} memberId={me.data.memberId} promptOnly />}
  </section>
}


function HomeMeeting({item,base,origin,now}: {item:Recruitment;base:string;origin:unknown;now:number}) {
  const {session,key}=useGroupSession(),client=useQueryClient()
  const vote=useMutation({mutationFn:(response:RecruitmentResponse)=>recruitmentApi.vote(session!,item.recruitmentId,response),
    onSuccess:()=>void client.invalidateQueries({queryKey:[...key,'recruitments']}),
    onError:()=>void client.invalidateQueries({queryKey:[...key,'recruitments']})})
  return <li data-recruitment-status={item.status}><Link to={base+'/recruitments/'+item.recruitmentId} state={origin}>
    <div className="home-meeting-info"><span className="recruitment-title-row"><strong>{item.title}</strong><RecruitmentStatus item={item} capacityOnly={item.status === 'CLOSED' && item.participatingCount >= item.capacity}/></span><span className="muted small-text">{new Date(item.startsAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}{item.status !== 'CLOSED' && ' · ' + deadlineRemaining(item.responseDeadline,now)}</span></div>
    <RecruitmentProgress item={item}/><ChevronRight size={16} aria-hidden="true"/>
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
