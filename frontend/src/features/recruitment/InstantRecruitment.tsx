import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Zap , ChevronRight } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useGroupSession } from '../member/Auth'
import { Feedback, Loading } from '../../components/Feedback'
import { Modal } from '../../components/Modal'
import { useUnsaved } from '../../hooks/useUnsaved'
import { api } from '../../api/client'
import { deadlineRemaining } from '../../hooks/useDeadlineClock'
import { RecruitmentProgress } from './RecruitmentProgress'
import { RecruitmentStatus } from './RecruitmentStatus'
import { recruitmentApi, type Recruitment } from './api'

const seoulDay = (time: number) => new Date(time).toLocaleDateString('sv-SE', {timeZone:'Asia/Seoul'})
const durationAllowed = (now:number,minutes:number) => seoulDay(now)===seoulDay(now+minutes*60000)

export function InstantRecruitment({items,base,origin,pending,error,retry}:{
  items:Recruitment[];base:string;origin:unknown;pending:boolean;error:unknown;retry:()=>void
}) {
  const {key}=useGroupSession(),client=useQueryClient()
  const [creating,setCreating]=useState(false),[now,setNow]=useState(Date.now)
  const nextDeadline=items.reduce((min,item)=>Math.min(min,Date.parse(item.responseDeadline)),Infinity)
  useEffect(()=>{
    if(!Number.isFinite(nextDeadline))return
    const tick=()=>setNow(Date.now())
    tick()
    const timer=window.setInterval(tick,1000)
    const refresh=window.setTimeout(()=>void client.invalidateQueries({queryKey:[...key,'recruitments','home']}),Math.max(0,nextDeadline-Date.now())+500)
    window.addEventListener('focus',tick)
    return()=>{window.clearInterval(timer);window.clearTimeout(refresh);window.removeEventListener('focus',tick)}
  // query keys are derived from the stable party revision; avoid resetting the deadline timer per tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[nextDeadline,key.join(':'),client])
  const active=items.filter(item=>Date.parse(item.responseDeadline)>now)
  return <section className="card party-home-meetings">
    <div className="section-head"><h2>즉석 모임</h2><button className="button small primary" onClick={()=>setCreating(true)}><Zap size={16} />즉석 모집</button></div>
    {pending?<Loading/>:error?<Feedback error={error} retry={retry}/>:active.length?
      <ul className="party-home-meeting-list">{active.map(item=><InstantCard key={item.recruitmentId} item={item} now={now} base={base} origin={origin}/>)}</ul>:
      <p className="muted small-text">진행 중인 즉석 모집이 없습니다.</p>}
    {creating&&<InstantForm onClose={()=>setCreating(false)}/>}
  </section>
}

function InstantCard({item,now,base,origin}:{item:Recruitment;now:number;base:string;origin:unknown}) {
  const {session,me,key}=useGroupSession(),client=useQueryClient()
  const own=item.authorMemberId===me.data?.memberId
  const joined=item.myResponse==='PARTICIPATING'
  const canConfirm=own||me.data?.role==='OWNER'
  const mutation=useMutation({mutationFn:async(action:'confirm'|'respond')=>{
    if(action==='confirm') await recruitmentApi.confirm(session!,item.recruitmentId)
    else if(own) await recruitmentApi.close(session!,item.recruitmentId)
    else await recruitmentApi.vote(session!,item.recruitmentId,joined?'DECLINED':'PARTICIPATING')
  },
    onSettled:()=>void client.invalidateQueries({queryKey:[...key,'recruitments']})})
  return <li data-recruitment-status={item.status}>
    <Link to={base+'/recruitments/'+item.recruitmentId} state={origin}>
      <div className="home-meeting-info"><span className="recruitment-title-row"><strong>{item.title}</strong><RecruitmentStatus item={item}/></span><span className="muted small-text">{deadlineRemaining(item.responseDeadline,now)}</span></div>
      <RecruitmentProgress item={item}/><ChevronRight size={16} aria-hidden="true"/>
    </Link>
    <div className="daily-attendance-actions home-meeting-vote">
      {canConfirm&&<button type="button" className="button primary" disabled={mutation.isPending}
        onClick={()=>{if(window.confirm('현재 참여 인원으로 모임을 확정하고 투표를 마감할까요?'))mutation.mutate('confirm')}}>모임 확정</button>}
      <button className={own||joined?'declined':'attending'} disabled={mutation.isPending||(!own&&!joined&&item.status==='FULL')}
        onClick={()=>{if(!own||window.confirm('즉석 모집을 중단할까요?'))mutation.mutate('respond')}}>
        {own?'모집 중단':joined?'참여 취소':'합류'}</button>
    </div>
    {mutation.error&&<Feedback error={mutation.error}/>}
  </li>
}

function InstantForm({onClose}:{onClose:()=>void}) {
  const {session,key}=useGroupSession(),client=useQueryClient()
  const members=useQuery({queryKey:[...key,'members'],queryFn:()=>api.members(session!)})
  const [title,setTitle]=useState(''),[description,setDescription]=useState(''),[capacity,setCapacity]=useState(2),[duration,setDuration]=useState(30)
  const [requestId,setRequestId]=useState(()=>crypto.randomUUID())
  const dirty=!!title||!!description||capacity!==2||duration!==30
  useUnsaved(dirty)
  const mutation=useMutation({mutationFn:()=>recruitmentApi.createInstant(session!,{title,description,capacity,durationMinutes:duration},requestId),
    onSuccess:()=>{void client.invalidateQueries({queryKey:[...key,'recruitments']});onClose()}})
  const now=Date.now(),max=Math.min(100,members.data?.length??0)
  function close(){if(!mutation.isPending&&(!dirty||window.confirm('작성 중인 모집 내용을 취소할까요?')))onClose()}
  function changed(){setRequestId(crypto.randomUUID());mutation.reset()}
  return <Modal title="즉석 모임 모집" onClose={close} className="recruitment-date-modal instant-recruitment-modal">
    <form className="recruitment-form-compact instant-recruitment-form" onSubmit={event=>{event.preventDefault();if(!mutation.isPending)mutation.mutate()}}>
      <label className="recruitment-compact-field">제목<input required maxLength={200} value={title} disabled={mutation.isPending} onChange={e=>{changed();setTitle(e.target.value)}}/></label>
      <div className="instant-recruitment-fields">
        <label className="recruitment-compact-field">정원 (본인 포함)<input type="number" min={2} max={Math.max(2,max)} required value={Number.isNaN(capacity) ? '' : capacity} disabled={mutation.isPending} onChange={e=>{changed();setCapacity(e.target.valueAsNumber)}}/></label>
        <label className="recruitment-compact-field">모집 시간<select value={duration} disabled={mutation.isPending} onChange={e=>{changed();setDuration(Number(e.target.value))}}>
          {[15,30,60].map(value=><option key={value} value={value} disabled={!durationAllowed(now,value)}>{value}분</option>)}
        </select></label>
      </div>
      <label className="recruitment-compact-field">설명 (선택)<textarea rows={2} maxLength={2000} value={description} disabled={mutation.isPending} onChange={e=>{changed();setDescription(e.target.value)}}/></label>
      <p className="muted small-text">작성자는 자동 참여하며, 모집은 오늘 자정 전에 마감됩니다.</p>
      {members.error&&<Feedback error={members.error} retry={()=>void members.refetch()}/>}
      {!durationAllowed(now,duration)&&<p role="alert">자정을 넘기지 않는 모집 시간을 선택해 주세요.</p>}
      {mutation.error&&<Feedback error={mutation.error}/>}
      <div className="recruitment-form-actions">
        <button className="button" type="button" onClick={close} disabled={mutation.isPending}>취소</button>
        <button className="button primary" type="submit" disabled={mutation.isPending||!title.trim()||!Number.isInteger(capacity)||capacity<2||capacity>max||!durationAllowed(now,duration)}>모집 시작</button>
      </div>
    </form>
  </Modal>
}
