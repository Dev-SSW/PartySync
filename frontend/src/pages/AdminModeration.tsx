import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'
import { ShieldAlert, X } from 'lucide-react'
import { request } from '../api/client'
import { useAccount } from '../features/account/AccountAuth'
import { Feedback, Loading } from '../components/Feedback'
import { Modal } from '../components/Modal'
import { AdminNav, AdminPageNavigation, type AdminPage } from './ServiceDesk'
import { useMobile } from '../hooks/useMobile'
import './serviceDesk.css'
import './adminModeration.css'

type Member = {userId:number;loginId:string;createdAt:string;lastLoginAt:string|null;restricted:boolean;restrictionId:number|null;reason:string|null;endsAt:string|null;groups:number;administrator:boolean}
type Restriction = {id:number;userId:number;loginId:string;reason:string;details:string;createdAt:string;endsAt:string|null;liftedAt:string|null;liftedReason:string|null}
type Appeal = {ticketId:number;restrictionId:number;userId:number;loginId:string;content:string;status:string;response:string|null;createdAt:string}
type FormAction = 'restrict'|'lift'
type DecisionAction = 'MAINTAIN'|'SHORTEN'|'LIFT'
type ConfirmedDecision = { ticketId: number; action: DecisionAction; reason: string; days: number | null }
const reasons: Record<string,string>={ABUSE:'운영정책 위반',SPAM:'스팸·반복 홍보',PRIVACY:'개인정보 침해',SECURITY:'계정·서비스 보안',OTHER:'기타'}
const localDate=(s:string|null|undefined)=>s?new Date(s).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'}):'별도 종료일 없음'

function useAllowedAdmin() {
  const account=useAccount()
  const q=useQuery({queryKey:['service','admin',account.account?.user.userId],
    queryFn:()=>request<{isAdmin:boolean}>('/service/admin/me',{auth:account.credentials}),
    enabled:account.ready,retry:false,staleTime:60000})
  return {account,q}
}
function AdminShell({children}:{children:ReactNode}){
  return <section className="page service-desk-page admin-v1-page"><div className="eyebrow">PARTYSYNC · ADMIN</div>
    <h1>관리자 설정</h1><p className="muted">회원 이용 제한과 이의제기를 관리합니다. 모든 주요 조치는 감사 기록에 남습니다.</p>
    <AdminNav/>{children}</section>
}
function ModerationNav(){
 const path=useLocation().pathname
 return <nav className="service-desk-tabs admin-v1-subnav" aria-label="회원 관리 기능">
   <Link to="/admin/members" aria-current={path==='/admin/members'?'page':undefined}>회원 관리</Link>
   <Link to="/admin/appeals" aria-current={path==='/admin/appeals'?'page':undefined}>이의제기 내역</Link>
 </nav>
}

/** Reuse existing desktop detail content as a mobile bottom sheet; actions remain unchanged. */
function AdminDetailPanel({title,open,onClose,children}:{title:string;open:boolean;onClose:()=>void;children:ReactNode}){
 const mobile=useMobile(),closeRef=useRef<HTMLButtonElement>(null)
 const closeHandler=useRef(onClose)
 closeHandler.current=onClose
 useEffect(()=>{
   if(!mobile||!open)return
   const previousOverflow=document.body.style.overflow
   document.body.style.overflow='hidden'
   closeRef.current?.focus()
   const keydown=(event:KeyboardEvent)=>{
     // Existing confirmation dialog takes precedence over the detail sheet.
     if(document.querySelector('.desk-moderation-modal'))return
     if(event.key==='Escape'){
       event.preventDefault()
       closeHandler.current()
       return
     }
     if(event.key!=='Tab')return
     const dialog=closeRef.current?.closest<HTMLElement>('[role="dialog"]')
     const controls=dialog?.querySelectorAll<HTMLElement>(
       'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled)'
     )
     if(!controls?.length)return
     const first=controls[0],last=controls[controls.length-1]
     if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}
     else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}
   }
   document.addEventListener('keydown',keydown)
   return ()=>{
     document.removeEventListener('keydown',keydown)
     document.body.style.overflow=previousOverflow
   }
 },[mobile,open])
 return <div className={open?'admin-v1-detail-frame is-open':'admin-v1-detail-frame'}>
   {mobile&&open&&<button type="button" className="admin-v1-detail-backdrop" aria-label="상세 패널 닫기"
     onClick={()=>onClose()} tabIndex={-1}/>}
   <section className="card admin-v1-detail-card" role={mobile&&open?'dialog':undefined}
     aria-modal={mobile&&open?true:undefined} aria-label={mobile&&open?title:undefined}>
     <div className="admin-v1-detail-heading"><h2>{title}</h2>
       {mobile&&open&&<button ref={closeRef} type="button" className="admin-v1-detail-close" aria-label="닫기" onClick={()=>onClose()}>
         <X size={20} aria-hidden="true"/>
       </button>}
     </div>
     {children}
   </section>
 </div>
}
export function AdminMembers(){
  const account=useAccount()
  return <AdminMemberList key={`${account.account?.user.userId}:${account.credentials?.generation}`}/>
}

function AdminMemberList(){
  const {account,q:admin}=useAllowedAdmin(),client=useQueryClient()
  const [typed,setTyped]=useState(''),[search,setSearch]=useState(''),[filter,setFilter]=useState('ALL')
  const [chosen,setChosen]=useState<Member|null>(null),[action,setAction]=useState<FormAction|null>(null)
  const [reason,setReason]=useState('ABUSE'),[days,setDays]=useState('7'),[detail,setDetail]=useState('')
  const [confirm,setConfirm]=useState(false)
  const [withdrawal,setWithdrawal]=useState<Member|null>(null),[withdrawn,setWithdrawn]=useState(false)
  const closeMember=()=>{
    const previous=chosen?.userId
    setChosen(null)
    if(previous) document.querySelector<HTMLButtonElement>('[data-admin-member="'+previous+'"]')?.focus()
  }
  const adminScope = [account.account?.user.userId, account.credentials?.generation]
  const members=useQuery({queryKey:['moderation','members',...adminScope,search,filter],
    queryFn:()=>request<Member[]>('/service/admin/members?query='+encodeURIComponent(search)+'&status='+filter,{auth:account.credentials}),
    enabled:admin.data?.isAdmin===true,retry:false})
  const history=useQuery({queryKey:['moderation','history',...adminScope,chosen?.userId],
    queryFn:()=>request<Restriction[]>('/service/admin/members/'+chosen?.userId+'/restrictions',{auth:account.credentials}),
    enabled:admin.data?.isAdmin===true&&!!chosen,retry:false})
  const mutation=useMutation({mutationFn:()=>{
    if(!chosen||!action)throw Error('No selected member')
    if(action==='restrict')return request<Restriction>('/service/admin/members/'+chosen.userId+'/restrictions',
      {auth:account.credentials,method:'POST',body:{reason,details:detail.trim(),days:days==='INDEFINITE'?null:Number(days)}})
    return request<Restriction>('/service/admin/restrictions/'+chosen.restrictionId+'/lift',
      {auth:account.credentials,method:'POST',body:{reason:detail.trim()}})
  },onSuccess:()=>{void client.invalidateQueries({queryKey:['moderation']});void client.invalidateQueries({queryKey:['service','admin']});setAction(null);setConfirm(false);setDetail('');setChosen(null)}})
  const open=(type:FormAction)=>{setAction(type);setConfirm(false);setDetail('');setReason('ABUSE');setDays('7')}
  if(!account.ready)return <AdminShell><p>관리자 계정 로그인이 필요합니다.</p><Link to="/login" className="button">로그인</Link></AdminShell>
  if(admin.isPending)return <Loading/>
  if(!admin.data?.isAdmin)return <AdminShell><Feedback error={admin.error||new Error('관리자 권한이 없습니다.')}/></AdminShell>
  return <AdminShell><ModerationNav/>
    <div className="desk-management-grid">
      <div className="card">
        <h2>회원 관리</h2><p className="muted">로그인 ID 또는 회원 번호로 검색할 수 있습니다.</p>
        {withdrawn&&<p role="status">회원 탈퇴 처리가 완료되었습니다.</p>}
        <form className="desk-search" onSubmit={(e:FormEvent)=>{e.preventDefault();setSearch(typed.trim())}}>
          <input aria-label="회원 검색" value={typed} maxLength={32} onChange={e=>setTyped(e.target.value)} placeholder="로그인 ID 또는 회원 번호 검색"/>
          <button className="button primary">검색</button>
        </form>
        <div className="desk-status-filters" aria-label="회원 상태 필터">{[['ALL','전체'],['NORMAL','정상'],['RESTRICTED','이용 제한']].map(([v,n])=>
          <button key={v} type="button" aria-pressed={v===filter} onClick={()=>{setFilter(v);setChosen(null)}}>{n}</button>)}</div>
        {members.isPending?<Loading/>:members.error?<Feedback error={members.error}/>:!members.data?.length?<p className="muted">검색 결과가 없습니다.</p>:
          <ul className="desk-members-list">{members.data.map(m=><li key={m.userId}>
            <button type="button" data-admin-member={m.userId} aria-current={m.userId===chosen?.userId?'true':undefined} onClick={()=>setChosen(m)}>
              <span><strong>{m.loginId}</strong><small>#{m.userId} · 파티 {m.groups}개 · {localDate(m.createdAt)}</small></span>
              <span className={'desk-member-status '+(m.restricted?'limited':'')}>{m.restricted?'이용 제한':'정상 이용'}</span>
            </button></li>)}</ul>}
        <p className="muted small-text">검색 결과는 최대 50명까지 표시합니다.</p>
      </div>
      <AdminDetailPanel title="회원 상세" open={!!chosen} onClose={closeMember}>
        {!chosen?<p className="muted">왼쪽 목록에서 회원을 선택해 주세요.</p>:<>
          <h3>{chosen.loginId} <small>#{chosen.userId}</small></h3>
          <p>가입일: {localDate(chosen.createdAt)}</p><p>최근 로그인: {chosen.lastLoginAt?localDate(chosen.lastLoginAt):"기록 없음"}</p>
          <p>참여 중인 파티: {chosen.groups}개</p>
          <p>현재 상태: <span className={'desk-member-status '+(chosen.restricted?'limited':'')}>{chosen.restricted?'이용 제한':'정상 이용'}</span></p>
          {chosen.restricted&&<p>제재 종료: {localDate(chosen.endsAt)}</p>}
          <div className="desk-actions">
            {!chosen.restricted?<button className="button danger" type="button"
              disabled={chosen.userId===account.account?.user.userId} onClick={()=>open('restrict')}>이용 제한 설정</button>:
              <button className="button" type="button" onClick={()=>open('lift')}>제재 해제</button>}
            {!chosen.administrator&&chosen.userId!==account.account?.user.userId&&
              <button className="button danger" type="button" onClick={()=>{
                setWithdrawn(false);setWithdrawal(chosen)
              }}>회원 탈퇴 처리</button>}
          </div>
          <h3>제재 이력</h3>
          {history.isPending?<Loading/>:history.error?<Feedback error={history.error}/>:
          !history.data?.length?<p className="muted">등록된 제재 이력이 없습니다.</p>:
          <ul className="desk-history">{history.data.map(item=><li key={item.id}>
            <strong>{reasons[item.reason]||item.reason}</strong> · {localDate(item.createdAt)}
            <p>{item.details}</p><small>{item.liftedAt?'해제됨: '+localDate(item.liftedAt):item.endsAt&&new Date(item.endsAt)<=new Date()?'기간 만료':'종료: '+localDate(item.endsAt)}</small>
          </li>)}</ul>}
          <Link to="/admin/appeals" className="button">이의제기 내역 보기</Link>
        </>}
      </AdminDetailPanel>
    </div>
    {withdrawal&&<AdminWithdrawalDialog member={withdrawal} onClose={()=>setWithdrawal(null)}
      onSuccess={()=>{
        setWithdrawal(null);setChosen(null);setWithdrawn(true)
        void client.invalidateQueries({queryKey:['moderation']})
        void client.invalidateQueries({queryKey:['service','admin']})
      }}/>}
    {action&&chosen&&<div className="desk-modal-backdrop" role="presentation">
      <section className="desk-moderation-modal card" role="dialog" aria-modal="true" aria-labelledby="moderation-modal-title">
        <h2 id="moderation-modal-title">{action==='restrict'?'이용 제한 설정':'제재 해제'}</h2>
        <p className="muted">회원: {chosen.loginId} (#{chosen.userId})</p>
        {action==='restrict'&&!confirm&&<div className="desk-form">
          <label>제재 사유<select value={reason} onChange={e=>setReason(e.target.value)}>{Object.entries(reasons).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>제재 기간<select value={days} onChange={e=>setDays(e.target.value)}><option value="1">1일</option><option value="7">7일</option><option value="30">30일</option><option value="INDEFINITE">별도 종료일 없음</option></select></label>
        </div>}
        {confirm?<p className="desk-confirm">선택한 회원에게 {action==='restrict'?'서비스 이용 제한을 적용':'기존 이용 제한을 해제'}합니다. 이 작업은 조치 기록에 남습니다.</p>:
          <label className="desk-form">구체적인 사유<textarea rows={4} maxLength={500} value={detail} onChange={e=>setDetail(e.target.value)} placeholder="조치 근거를 10자 이상 입력하세요."/></label>}
        {mutation.error&&<Feedback error={mutation.error}/>}
        <div className="desk-actions"><button className="button" type="button" onClick={()=>{setAction(null);setConfirm(false);mutation.reset()}}>취소</button>
          {confirm?<><button className="button" type="button" onClick={()=>setConfirm(false)}>이전</button>
            <button className="button danger" type="button" disabled={mutation.isPending} onClick={()=>mutation.mutate()}>{mutation.isPending?'처리 중…':'최종 확인'}</button></>:
          <button className="button primary" disabled={detail.trim().length<10} type="button" onClick={()=>setConfirm(true)}>다음: 조치 확인</button>}
        </div>
      </section>
    </div>}
  </AdminShell>
}

function AdminWithdrawalDialog({member,onClose,onSuccess}:{member:Member;onClose:()=>void;onSuccess:()=>void}){
  const account=useAccount()
  const [reason,setReason]=useState(''),[loginId,setLoginId]=useState('')
  const [identityVerified,setIdentityVerified]=useState(false),[confirm,setConfirm]=useState(false)
  const submitted=useRef(false)
  const mutation=useMutation({
    mutationFn:()=>request<void>(`/service/admin/members/${member.userId}/withdrawal`,{
      auth:account.credentials,method:'POST',body:{reason:reason.trim(),loginId,identityVerified,confirmed:true},
    }),onSuccess,onSettled:()=>{submitted.current=false},
  })
  const valid=identityVerified&&loginId===member.loginId&&reason.trim().length>=10
  return <Modal title="회원 탈퇴 처리" className="desk-moderation-modal"
    onClose={()=>{if(!submitted.current)onClose()}}>
    <p>대상 회원 <strong>{member.loginId}</strong> (#{member.userId})</p>
    {confirm?<p className="desk-confirm">선택한 회원의 계정과 인증 정보를 삭제합니다. 이 작업은 되돌릴 수 없으며 감사 기록에 남습니다.</p>:
      <div className="desk-form">
        <label>탈퇴 사유<textarea value={reason} maxLength={500} rows={4} onChange={e=>setReason(e.target.value)}
          placeholder="조치 근거를 10자 이상 입력하세요."/></label>
        <label><input type="checkbox" checked={identityVerified} onChange={e=>setIdentityVerified(e.target.checked)}/> 본인 확인을 완료했습니다.</label>
        <label>대상 아이디 재입력<input value={loginId} maxLength={32} autoComplete="off" onChange={e=>setLoginId(e.target.value)}/></label>
      </div>}
    {mutation.error&&<Feedback error={mutation.error}/>}
    <div className="desk-actions">
      <button type="button" className="button" disabled={mutation.isPending} onClick={onClose}>취소</button>
      {confirm?<>
        <button type="button" className="button" disabled={mutation.isPending} onClick={()=>{mutation.reset();setConfirm(false)}}>이전</button>
        <button type="button" className="button danger" disabled={!valid||mutation.isPending} onClick={()=>{
          if(!valid||submitted.current)return
          submitted.current=true;mutation.mutate()
        }}>{mutation.isPending?'처리 중…':'최종 탈퇴 확인'}</button>
      </>:<button type="button" className="button danger" disabled={!valid} onClick={()=>setConfirm(true)}>다음: 탈퇴 확인</button>}
    </div>
  </Modal>
}
export function AdminAppeals(){
  const account=useAccount()
  return <AdminAppealList key={`${account.account?.user.userId}:${account.credentials?.generation}`}/>
}

function AdminAppealList(){
  const {account,q:admin}=useAllowedAdmin(),client=useQueryClient()
  const [selected,setSelected]=useState<Appeal|null>(null),[action,setAction]=useState<DecisionAction>('MAINTAIN')
  const [days,setDays]=useState('7'),[reason,setReason]=useState(''),[confirm,setConfirm]=useState<ConfirmedDecision|null>(null)
  const [page,setPage]=useState(0),[pendingOnly,setPendingOnly]=useState(false)
  const closeAppeal=()=>{
    if(mutation.isPending)return
    const previous=selected?.ticketId
    setSelected(null)
    setConfirm(null)
    if(previous) document.querySelector<HTMLButtonElement>('[data-admin-appeal="'+previous+'"]')?.focus()
  }
  const appeals=useQuery({queryKey:['moderation','appeals',account.account?.user.userId,account.credentials?.generation,page,pendingOnly],queryFn:()=>request<AdminPage<Appeal>>('/service/admin/appeals/page?page='+page+'&pendingOnly='+pendingOnly,{auth:account.credentials}),
    enabled:admin.data?.isAdmin===true,retry:false})
  const mutation=useMutation({mutationFn:({ticketId,...body}:ConfirmedDecision)=>request<Appeal>('/service/admin/appeals/'+ticketId+'/decision',
    {auth:account.credentials,method:'POST',body}),
    onSuccess:()=>{void client.invalidateQueries({queryKey:['moderation']});void client.invalidateQueries({queryKey:['service','admin']});setSelected(null);setReason('');setConfirm(null)}})
  if(appeals.data?.page===page){
    const last=Math.max(0,Math.ceil(appeals.data.totalElements/appeals.data.size)-1)
    if(page>last)setPage(last)
  }
  if(!account.ready)return <AdminShell><p>관리자 계정 로그인이 필요합니다.</p></AdminShell>
  if(admin.isPending)return <Loading/>
  if(!admin.data?.isAdmin)return <AdminShell><p>관리자 권한이 없습니다.</p></AdminShell>
  return <AdminShell><ModerationNav/><div className="desk-management-grid">
    <div className="card"><h2>이의제기 내역</h2>
      <label><input type="checkbox" checked={pendingOnly} disabled={mutation.isPending} onChange={event=>{
        closeAppeal();setPendingOnly(event.target.checked);setPage(0)
      }}/> 미처리만 보기</label>
      {appeals.isPending?<Loading/>:appeals.error?<Feedback error={appeals.error}/>:
      !appeals.data?.content.length?<p className="muted">접수된 이의제기가 없습니다.</p>:<ul className="desk-members-list">{appeals.data.content.map(a=>
        <li key={a.ticketId}><button type="button" data-admin-appeal={a.ticketId} disabled={mutation.isPending} onClick={()=>{setSelected(a);setReason('');setDays('7');setConfirm(null);setAction('MAINTAIN');mutation.reset()}} aria-current={selected?.ticketId===a.ticketId?'true':undefined}>
          <span><strong>#{a.ticketId} {a.loginId}</strong><small>{localDate(a.createdAt)} · 제재 #{a.restrictionId}</small></span>
          <span className="desk-member-status">{a.status==='RESOLVED'?'처리 완료':'검토 중'}</span></button></li>)}</ul>}
      {appeals.data&&<AdminPageNavigation data={appeals.data} pending={appeals.isFetching||mutation.isPending} onMove={next=>{closeAppeal();setPage(next)}}/>}
    </div>
    <AdminDetailPanel title="이의제기 상세" open={!!selected} onClose={closeAppeal}>{!selected?<p className="muted">왼쪽에서 접수 내역을 선택해 주세요.</p>:<>
      <p><strong>#{selected.ticketId}</strong> · {selected.loginId} (회원 #{selected.userId})</p>
      <p className="muted">접수일: {localDate(selected.createdAt)}</p>
      <div className="desk-appeal-content">{selected.content}</div>
      {selected.status==='RESOLVED'?<><h3>처리 결과</h3><p>{selected.response}</p></>:<>
        <div className="desk-form">
          <label>결정<select value={action} disabled={mutation.isPending} onChange={e=>{setAction(e.target.value as DecisionAction);setConfirm(null)}}>
            <option value="MAINTAIN">기존 제재 유지</option><option value="SHORTEN">제재 기간 단축</option><option value="LIFT">제재 즉시 해제</option>
          </select></label>
          {action==='SHORTEN'&&<label>변경 기간<select value={days} disabled={mutation.isPending} onChange={e=>{setDays(e.target.value);setConfirm(null)}}>
            <option value="1">현재부터 1일</option><option value="7">현재부터 7일</option><option value="30">현재부터 30일</option>
          </select></label>}
          <label>검토 결과 및 안내<textarea rows={5} value={reason} maxLength={500} disabled={mutation.isPending}
            onChange={e=>{setReason(e.target.value);setConfirm(null)}} placeholder="결정 근거를 10자 이상 작성해 주세요."/></label>
        </div>
        {confirm&&<p className="desk-confirm">이의제기 처리 결과가 저장되며, 선택한 제재 변경이 즉시 반영됩니다.</p>}
        {mutation.error&&<Feedback error={mutation.error}/>}
        <div className="desk-actions">{confirm?<button className="button" type="button" disabled={mutation.isPending} onClick={()=>setConfirm(null)}>이전</button>:null}
          <button className="button primary" disabled={reason.trim().length<10||mutation.isPending} onClick={()=>confirm?mutation.mutate(confirm):setConfirm({ticketId:selected.ticketId,action,reason:reason.trim(),days:action==='SHORTEN'?Number(days):null})}>
          {confirm?'결과 확정':'처리 확인'}</button></div>
      </>}
    </>}</AdminDetailPanel>
  </div></AdminShell>
}
type MyRestriction = {restricted:boolean;restriction?:Restriction}
function useMyRestriction(watch = false) {
 const account=useAccount()
 const q=useQuery({queryKey:['account','restriction',account.account?.user.userId,account.credentials?.generation],
   queryFn:()=>request<MyRestriction>('/service/restrictions/me',{auth:account.credentials}),
   enabled:account.ready,retry:false,staleTime:15000,refetchOnWindowFocus:true,
   refetchInterval:query=>watch&&query.state.data?.restricted?15000:false})
 const expires = q.data?.restricted ? q.data.restriction?.endsAt : null
 const refetch = q.refetch
 useEffect(()=>{
   if(!watch||!account.ready||!expires)return
   const delay=Date.parse(expires)-Date.now()
   if(!Number.isFinite(delay)||delay<=0||delay>2147483647)return
   const timer=window.setTimeout(()=>void refetch(),delay)
   return ()=>window.clearTimeout(timer)
 },[watch,account.ready,account.credentials?.generation,expires,refetch])
 return {account,q}
}
export function AccountRestrictionView(){
 const {account,q}=useMyRestriction(),client=useQueryClient(),[content,setContent]=useState('')
 const send=useMutation({mutationFn:()=>request<{ticketId:number}>('/service/restrictions/appeal',{
   auth:account.credentials,method:'POST',body:{content:content.trim()}}),
   onSuccess:()=>{void client.invalidateQueries({queryKey:['support','mine']});setContent('')}})
 if(!account.ready)return <section className="page service-desk-page"><h1>이용 제한 안내</h1><p>로그인 후 이용 제한 내역을 확인할 수 있습니다.</p><Link to="/login" className="button primary">로그인</Link></section>
 return <section className="page service-desk-page"><div className="eyebrow">PARTYSYNC · ACCOUNT</div>
   <h1>이용 제한 안내</h1>
   {q.error&&<Feedback error={q.error} retry={()=>void q.refetch()}/>}
   {q.isPending?<Loading/>:!q.data?null:
     !q.data?.restricted?<div className="card"><h2>현재 이용 제한이 없습니다.</h2><Link to="/" className="button primary">홈으로 돌아가기</Link></div>:
     <><div className="card desk-restriction-alert"><ShieldAlert size={24}/><div><h2>서비스 이용이 제한되었습니다.</h2>
       <p>제재 사유: {reasons[q.data.restriction?.reason||'']||q.data.restriction?.reason}</p>
       <p>조치 내용: {q.data.restriction?.details}</p><p>적용일: {localDate(q.data.restriction?.createdAt)}</p>
       <p>종료일: {localDate(q.data.restriction?.endsAt)}</p></div></div>
       <form className="card desk-form" onSubmit={e=>{e.preventDefault();send.mutate()}}>
         <h2>이의제기 신청</h2><p className="muted">이용 제한 조치에 이의가 있다면 사유를 작성해 주세요. 기존에 접수한 건이 검토 중이라면 중복 접수할 수 없습니다.</p>
         <label>이의제기 내용<textarea rows={5} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)}
           placeholder="조치 내용과 관련된 사실관계 및 재검토 요청 사유를 작성해 주세요."/></label>
         {send.error&&<Feedback error={send.error}/>}
         {send.isSuccess&&<p role="status">이의제기가 접수되었습니다. 접수 번호: #{send.data.ticketId}</p>}
         <div className="desk-actions"><Link to="/support" className="button">접수 내역 확인</Link>
           <button className="button primary" disabled={content.trim().length<10||send.isPending}>이의제기 제출</button></div>
       </form></>}
 </section>
}
export function AccountRestrictionGate({children}:{children:React.ReactNode}){
 const {account,q}=useMyRestriction(true)
 const location=useLocation().pathname
 const allowed=location==='/restricted'||location==='/support'||/^\/support\/[0-9]+$/.test(location)
 if(q.data?.restricted&&!allowed)return <AccountRestrictionView key={`${account.account?.user.userId}:${account.credentials?.generation}`}/>
 return <>{children}</>
}
