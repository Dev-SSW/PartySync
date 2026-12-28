import { useEffect, useRef, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUnsaved } from '../hooks/useUnsaved'
import { pwaDetailOrigin } from '../features/pwa/navigation'
import { usePwaParentAction, usePwaParentLink } from '../features/pwa/usePwaParentLink'
import { ArrowLeft, ArrowRight, ChevronDown, ClipboardList, Flag, Mail, Megaphone, Shield } from 'lucide-react'
import { supportGroupQuery } from '../features/support/supportContext'
import { SupportEmail } from '../components/SupportEmail'
import { Modal } from '../components/Modal'
import { TargetReportDialog, type ReportTargetType } from '../features/support/TargetReportDialog'
import { ApiError, request, type AccountCredentials, type Credentials } from '../api/client'
import { useAccount } from '../features/account/AccountAuth'
import { useAuth } from '../features/member/Auth'
import { useMobile } from '../hooks/useMobile'
import { Feedback, Loading } from '../components/Feedback'
import './serviceDesk.css'
import './adminMobileV1.css'

type Ticket = { id:number; kind:'INQUIRY'|'REPORT'|'PRIVACY'; category:string; title:string; content:string; status:string; groupId:number|null; targetType:string|null; targetId:number|null; response:string|null; createdAt:string; updatedAt:string }
type Notice = { id:number; title:string; content:string; published:boolean; createdAt:string }
type Audit = {id:number;action:string;ticketId:number|null;detail:string;createdAt:string}
export type AdminPage<T> = {content:T[];page:number;size:number;totalElements:number;hasNext:boolean}
type TicketPage = AdminPage<Ticket>
export function AdminPageNavigation({data,onMove,pending}:{data:AdminPage<unknown>;onMove:(page:number)=>void;pending:boolean}) {
 return <div className="pagination">
   <button className="button small" type="button" disabled={data.page===0||pending} onClick={()=>onMove(data.page-1)}>이전</button>
   <span>{data.page+1}페이지 · 전체 {data.totalElements}건</span>
   <button className="button small" type="button" disabled={!data.hasNext||pending} onClick={()=>onMove(data.page+1)}>다음</button>
 </div>
}
type RoleAuth=AccountCredentials|Credentials
const statuses:Record<string,string>={RECEIVED:'접수',REVIEWING:'검토 중',RESOLVED:'처리 완료',REJECTED:'반려'}
const categories=[['ACCOUNT','계정'],['PARTY','파티'],['CONTENT','콘텐츠'],['ABUSE','신고'],['PRIVACY','개인정보'],['OTHER','기타']]
const kinds=[['INQUIRY','일반 문의'],['PRIVACY','개인정보 요청']]
const ticketKinds:Record<Ticket['kind'],string>={INQUIRY:'문의',PRIVACY:'개인정보 요청',REPORT:'신고'}
const reportedTargets:Record<string,string>={POST:'게시글',COMMENT:'댓글',CHAT:'채팅 메시지',MEMBER:'파티원'}
const date=(s:string)=>new Date(s).toLocaleString('ko-KR',{timeZone:'Asia/Seoul'})
const privacyDue=(s:string)=>date(new Date(new Date(s).getTime()+10*24*60*60*1000).toISOString())

function useSupportCredentials():RoleAuth|undefined {
 const account=useAccount()
 const {sessions}=useAuth()
 const location=useLocation()
 const raw=new URLSearchParams(location.search).get('groupId')
 // Explicit party context always wins, even while an unrelated account is logged in.
 if(raw!==null){
  const id=Number(raw)
  const session=Number.isSafeInteger(id)&&id>0?sessions.find(s=>s.groupId===id):undefined
  return session?{groupId:session.groupId,token:session.token}:undefined
 }
 const session=sessions[0]
 return account.ready&&account.credentials?account.credentials:
   session?{groupId:session.groupId,token:session.token}:undefined
}
function SupportNav(){
 const groupQuery=supportGroupQuery(useLocation().search)
 return <nav className="service-desk-tabs" aria-label="고객지원 메뉴">
  <Link to={'/help'+groupQuery}>도움말</Link><Link to={'/support'+groupQuery}>문의·신고</Link><Link to={'/support/new'+groupQuery}>문의 작성</Link><Link to={'/support/report'+groupQuery}>신고 작성</Link><Link to={'/service-info'+groupQuery}>서비스 정보</Link>
 </nav>
}
export function SupportCenter(){
 const location=useLocation()
 const groupQuery=supportGroupQuery(location.search)
 const entryState={partySyncPwaDetailOrigin:pwaDetailOrigin(location)}
 const auth=useSupportCredentials(),list=useQuery({queryKey:['support','mine',auth?.token],queryFn:()=>request<Ticket[]>('/service/tickets',{auth}),enabled:!!auth,retry:false})
 const notices=useQuery({queryKey:['service','notices'],queryFn:()=>request<Notice[]>('/service/notices'),retry:false})
 return <section className="page service-desk-page service-desk-home">
  <p className="desk-breadcrumb">고객지원 / 문의·신고</p>
  <header className="desk-home-intro"><h1>어떤 도움이 필요하신가요?</h1><p>접수한 내용과 처리 결과는 아래에서 확인할 수 있습니다.</p></header>
  <section className="desk-notices desk-notices-featured" aria-labelledby="service-notices-heading">
    <div className="desk-section-head"><h2 id="service-notices-heading"><Megaphone size={18} aria-hidden="true"/> 서비스 공지</h2><span>운영 안내</span></div>
    {notices.isPending?<p className="muted small-text">공지 확인 중…</p>:notices.error?<Feedback error={notices.error} retry={()=>void notices.refetch()}/>:
      notices.data?.length?notices.data.map(n=><details key={n.id} className="desk-detail"><summary>{n.title}<small>{date(n.createdAt)}</small></summary><p className="desk-content">{n.content}</p></details>):
      <p className="muted small-text">현재 등록된 서비스 공지가 없습니다.</p>}
  </section>
  <nav className="desk-choice-grid" aria-label="문의·신고 작성">
   <Link className="desk-choice desk-choice-primary" aria-label="문의하기" to={'/support/new'+groupQuery} state={entryState}>
    <span className="desk-choice-icon" aria-hidden="true"><Mail size={21}/></span>
    <strong>문의하기</strong><span className="desk-choice-desc">계정·파티·서비스 이용에 관한 질문</span>
    <span className="desk-choice-link">문의 작성 <ArrowRight size={15}/></span>
   </Link>
   <Link className="desk-choice" aria-label="신고하기" to={'/support/report'+groupQuery} state={entryState}>
    <span className="desk-choice-icon" aria-hidden="true"><Flag size={21}/></span>
    <strong>신고하기</strong><span className="desk-choice-desc">부정 이용이나 콘텐츠 관련 문제 신고</span>
    <span className="desk-choice-link">신고 작성 <ArrowRight size={15}/></span>
   </Link>
  </nav>
  <Link className="desk-privacy-strip" to={'/support/new'+(groupQuery?groupQuery+'&kind=privacy':'?kind=privacy')} state={entryState}>
   <span><strong>개인정보 정정·삭제 요청</strong><small>관련 요청은 별도 유형으로 접수합니다.</small></span>
   <span className="desk-privacy-link">요청 작성 <ArrowRight size={15}/></span>
  </Link>
  <section className="desk-history" aria-labelledby="desk-history-heading">
   <div className="desk-section-head"><h2 id="desk-history-heading">내 문의·신고 내역</h2><span>최근 접수 순</span></div>
   {!auth?<div className="card desk-history-card"><p className="muted">로그인 또는 참여 중인 파티의 인증정보가 있어야 내역을 확인할 수 있습니다.</p><Link className="button small" to="/login">로그인</Link></div>:
    <div className="card desk-history-card">{list.isPending?<Loading/>:list.error?<Feedback error={list.error} retry={()=>void list.refetch()}/>:list.data?.length?
     <ul className="desk-list">{list.data.map(t=><li key={t.id}><Link to={'/support/'+t.id+groupQuery} state={entryState}><div><strong>{t.title}</strong><p className="muted">{ticketKinds[t.kind]} · {date(t.createdAt)}</p></div><span className="desk-status">{statuses[t.status]||t.status}</span></Link></li>)}</ul>
     :<p className="muted desk-empty-history">등록된 문의·신고 내역이 없습니다.</p>}</div>}
  </section>
  <div className="desk-help-links"><Link to={'/help'+groupQuery}>자주 묻는 질문</Link><Link to={'/service-info'+groupQuery}>서비스 정보</Link></div>
  <section className="desk-email-area" aria-label="이메일 고객지원">
   <p>로그인이 어렵거나 서비스 내 문의를 이용할 수 없다면 이메일로 연락하세요.</p>
   <SupportEmail/>
  </section>
 </section>
}
export function SupportForm(){
 const [params]=useSearchParams()
 const location=useLocation()
 const groupQuery=supportGroupQuery(location.search)
 const close=usePwaParentAction('/support'+groupQuery)
 const auth=useSupportCredentials(),nav=useNavigate(),client=useQueryClient()
 const [kind,setKind]=useState<'INQUIRY'|'PRIVACY'>(params.get('kind')==='privacy'?'PRIVACY':'INQUIRY'),[category,setCategory]=useState('OTHER'),[title,setTitle]=useState(''),[content,setContent]=useState('')
 const [destination,setDestination]=useState<string|null>(null)
 useUnsaved(!destination && (title.length>0 || content.length>0),
   '작성 중인 문의 내용이 저장되지 않았습니다. 이동할까요?')
 useEffect(()=>{if(destination)nav(destination,{replace:true,state:location.state})},[destination,nav,location.state])
 const mutation=useMutation({mutationFn:()=>request<Ticket>('/service/tickets',{auth,method:'POST',body:{kind,category:kind==='PRIVACY'?'PRIVACY':category,title:title.trim(),content:content.trim(),...(auth&&'groupId' in auth?{groupId:auth.groupId}:{})}}),
   onSuccess:t=>{void client.invalidateQueries({queryKey:['support','mine']});setDestination('/support/'+t.id+('groupId' in (auth||{}) ? '?groupId='+(auth as Credentials).groupId : ''))}})
 return <><SupportCenter/>{createPortal(<Modal historyManaged title="문의 작성" onClose={close} className="support-compose-modal support-compose-v2">
 <p className="muted desk-compose-intro">문의 내용과 처리 결과는 내 문의·신고 내역에서 확인합니다.</p>
 {kind==='PRIVACY'&&<p className="muted small-text desk-privacy-help">삭제·정정 대상의 파티명, 게시글/댓글/채팅 위치, 작성일과 삭제를 원하는 개인정보 종류를 알려 주세요. 본인 여부를 확인한 뒤 원칙적으로 접수일로부터 10일 이내에 처리 결과 또는 제한 사유와 이의제기 방법을 안내합니다. 회원 탈퇴 후에는 이메일(partysync2@gmail.com)로 문의할 수 있습니다.</p>}
 {!auth?<p className="feedback error">계정 로그인 또는 기존 파티 참여 인증정보가 필요합니다.</p>:
 <form className="desk-form desk-compose-form" onSubmit={(e:FormEvent)=>{e.preventDefault();if(!mutation.isPending)mutation.mutate()}}>
  <div className="desk-compose-grid">
   <label>문의 구분<select value={kind} onChange={e=>setKind(e.target.value as 'INQUIRY'|'PRIVACY')} disabled={mutation.isPending}>{kinds.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
   {kind==='INQUIRY'&&<label>문의 유형<select value={category} onChange={e=>setCategory(e.target.value)} disabled={mutation.isPending}>{categories.filter(([v])=>v!=='ABUSE').map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>}
  </div>
  <label className="desk-compose-field"><span className="desk-field-heading"><span>제목 <span className="desk-required" aria-hidden="true">*</span></span><small aria-hidden="true">{title.length}/120</small></span>
   <input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} disabled={mutation.isPending} placeholder="문의 내용을 간단히 입력하세요"/></label>
  <label className="desk-compose-field"><span className="desk-field-heading"><span>내용 <span className="desk-required" aria-hidden="true">*</span></span><small aria-hidden="true">{content.length}/4,000</small></span>
   <textarea required rows={5} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)} disabled={mutation.isPending} placeholder="문제 상황과 필요한 도움을 작성하세요."/></label>
  <p className="desk-compose-note">보안을 위해 비밀번호·복구 코드·인증 토큰은 입력하지 마세요.</p>
  <p className="desk-compose-footnote">파일 첨부는 지원하지 않습니다.</p>
  {mutation.error&&<Feedback error={mutation.error}/>}<div className="desk-actions desk-compose-actions"><button className="button" type="button" disabled={mutation.isPending} onClick={close}>취소</button><button className="button primary" disabled={!title.trim()||!content.trim()||mutation.isPending}>{mutation.isPending?'접수 중…':'문의 접수'}</button></div>
 </form>}
 </Modal>,document.body)}</>
}
export function SupportReportForm(){
 const location=useLocation()
 const groupQuery=supportGroupQuery(location.search)
 const close=usePwaParentAction('/support'+groupQuery)
 const auth=useSupportCredentials(),nav=useNavigate(),client=useQueryClient()
 const [category,setCategory]=useState<'ABUSE'|'CONTENT'>('ABUSE')
 const [title,setTitle]=useState(''),[content,setContent]=useState('')
 const [destination,setDestination]=useState<string|null>(null)
 useUnsaved(!destination && (title.length>0 || content.length>0),
   '작성 중인 신고 내용이 저장되지 않았습니다. 이동할까요?')
 useEffect(()=>{if(destination)nav(destination,{replace:true,state:location.state})},[destination,nav,location.state])
 const partyId=auth && 'groupId' in auth ? auth.groupId : null
 const mutation=useMutation({mutationFn:()=>request<Ticket>('/service/tickets',{auth,method:'POST',body:{
   kind:'REPORT',category,title:title.trim(),content:content.trim(),...(partyId!==null?{groupId:partyId}:{})
  }}),onSuccess:t=>{void client.invalidateQueries({queryKey:['support','mine']});setDestination('/support/'+t.id+(partyId!==null?'?groupId='+partyId:''))}})
 return <><SupportCenter/>{createPortal(<Modal historyManaged title="신고 작성" onClose={close} className="support-compose-modal support-compose-v2">
  <p className="muted desk-compose-intro">서비스 또는 파티 내 문제를 신고합니다.</p>
  {!auth?<div><p role="alert">신고하려면 계정 로그인 또는 참여 중인 파티의 인증정보가 필요합니다.</p><Link className="button" to="/login">로그인</Link></div>:
  <form className="desk-form desk-compose-form" onSubmit={e=>{e.preventDefault();if(!mutation.isPending)mutation.mutate()}}>
    {partyId!==null&&<div className="desk-report-context"><strong>파티 내 문제 신고</strong><small>선택한 파티의 신고로 접수됩니다.</small></div>}
    <fieldset className="desk-report-types">
      <legend>신고 유형</legend>
      <div className="desk-report-type-choices">
        <label className={'desk-report-type'+(category==='ABUSE'?' selected':'')}>
          <input type="radio" name="support-report-category" value="ABUSE" checked={category==='ABUSE'} disabled={mutation.isPending} onChange={()=>setCategory('ABUSE')}/>
          <span>운영정책 위반·부정 이용</span>
        </label>
        <label className={'desk-report-type'+(category==='CONTENT'?' selected':'')}>
          <input type="radio" name="support-report-category" value="CONTENT" checked={category==='CONTENT'} disabled={mutation.isPending} onChange={()=>setCategory('CONTENT')}/>
          <span>콘텐츠 관련 문제</span>
        </label>
      </div>
    </fieldset>
    <label className="desk-compose-field"><span className="desk-field-heading"><span>신고 제목 <span className="desk-required" aria-hidden="true">*</span></span><small aria-hidden="true">{title.length}/120</small></span>
      <input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} disabled={mutation.isPending} placeholder="문제를 간단히 요약하세요."/></label>
    <label className="desk-compose-field"><span className="desk-field-heading"><span>신고 사유 및 설명 <span className="desk-required" aria-hidden="true">*</span></span><small aria-hidden="true">{content.length}/4,000</small></span>
      <textarea required rows={5} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)} disabled={mutation.isPending} placeholder="발생 상황과 관련 시간·위치를 구체적으로 적어 주세요."/></label>
    <p className="desk-compose-note">신고는 운영자가 검토하며 접수만으로 자동 제재되거나 콘텐츠가 삭제되지는 않습니다.</p>
    <p className="desk-compose-footnote">특정 게시글·댓글·채팅 메시지·파티원은 해당 항목의 신고 버튼을 이용하세요. 파일 첨부는 지원하지 않습니다. 비밀번호·인증 토큰은 적지 마세요.</p>
    {mutation.error&&<Feedback error={mutation.error}/>}
    <div className="desk-actions desk-compose-actions"><button className="button" type="button" disabled={mutation.isPending} onClick={close}>취소</button><button className="button primary" disabled={mutation.isPending||!title.trim()||!content.trim()}>{mutation.isPending?'접수 중…':'신고 제출'}</button></div>
  </form>}
 </Modal>,document.body)}</>
}
export function SupportDetail(){
 const {id}=useParams(),auth=useSupportCredentials()
 const account=useAccount()
 const valid=/^[1-9]\d*$/.test(id||'') && Number.isSafeInteger(Number(id))
 const groupQuery=supportGroupQuery(useLocation().search)
 const parent=usePwaParentLink('/support'+groupQuery)
 const q=useQuery({queryKey:['support','detail',id,auth?.token],queryFn:()=>request<Ticket>('/service/tickets/'+id,{auth}),enabled:!!auth && valid,retry:false})
 const missing=q.error instanceof ApiError && q.error.status===404
 return <section className="page service-desk-page"><SupportNav/><Link className="back-link" {...parent}><ArrowLeft size={16}/>문의·신고 목록으로</Link><h1>문의·신고 상세</h1>
  {!valid?<p role="alert">문의·신고 번호를 확인해 주세요.</p>:
   !auth?(account.restoring||account.validating?<Loading/>:<div className="card"><p>로그인 또는 참여 중인 파티의 인증정보가 있어야 상세 내역을 확인할 수 있습니다.</p><Link className="button" to="/login">로그인</Link></div>):
   q.isPending?<Loading/>:missing?<p role="alert">문의·신고 내역을 찾을 수 없습니다.</p>:
   q.error?<Feedback error={q.error} retry={()=>void q.refetch()}/>:q.data&&<article className="card desk-detail-view"><div className="desk-detail-head"><h2>{q.data.title}</h2><span className="desk-status">{statuses[q.data.status]||q.data.status}</span></div><p className="muted">{date(q.data.createdAt)}</p><p className="desk-content">{q.data.content}</p><h3>운영자 답변</h3><p className="desk-content">{q.data.response||'아직 답변이 등록되지 않았습니다.'}</p></article>}</section>
}
export function ReportPage(){
 const {groupId}=useParams(),[params]=useSearchParams(),nav=useNavigate()
 const targetType=params.get('targetType'),targetId=Number(params.get('targetId'))
 const valid=['POST','COMMENT','CHAT','MEMBER'].includes(targetType||'') && Number.isSafeInteger(targetId)&&targetId>0
 const close=()=>nav('/groups/'+groupId)
 return <section className="page service-desk-page">
  {!valid?<div className="card"><h1>신고 대상 확인</h1><p>유효한 신고 대상을 선택해 주세요.</p><Link to={'/groups/'+groupId} className="button">파티로 돌아가기</Link></div>:
  <TargetReportDialog historyManaged targetType={targetType as ReportTargetType} targetId={targetId} onClose={close}/>}
 </section>
}
const adminRoutes=[
  { to:'/admin', label:'대시보드' },
  { to:'/admin/tickets', label:'문의·신고' },
  { to:'/admin/members', label:'회원 관리' },
  { to:'/admin/notices', label:'서비스 공지' },
  { to:'/admin/audit', label:'조치 기록' },
] as const
export function AdminNav(){
  const location=useLocation(), mobile=useMobile()
  const [expanded,setExpanded]=useState(false)
  const trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLElement>(null)
  const activePath=location.pathname==='/admin/appeals'?'/admin/members':location.pathname
  const active=adminRoutes.find(row=>row.to===activePath)??adminRoutes[0]
  const currentLabel=location.pathname==='/admin/appeals'?'회원 관리 / 이의제기':active.label
  useEffect(()=>setExpanded(false),[location.pathname,mobile])
  useEffect(()=>{
    if(!expanded)return
    function onPointer(event:PointerEvent){
      if(event.target instanceof Node && !trigger.current?.contains(event.target) && !menu.current?.contains(event.target))
        setExpanded(false)
    }
    function onKey(event:KeyboardEvent){
      if(event.key!=='Escape')return
      event.preventDefault()
      setExpanded(false)
      trigger.current?.focus()
    }
    document.addEventListener('pointerdown',onPointer)
    document.addEventListener('keydown',onKey)
    return ()=>{
      document.removeEventListener('pointerdown',onPointer)
      document.removeEventListener('keydown',onKey)
    }
  },[expanded])
  if(!mobile)return <nav className="service-desk-tabs admin-v1-desktop-nav" aria-label="관리자 메뉴">
    {adminRoutes.map(row=><Link key={row.to} to={row.to} aria-current={activePath===row.to?'page':undefined}>{row.label}</Link>)}
  </nav>
  return <div className="admin-v1-mobile-nav">
    <button ref={trigger} type="button" className="admin-v1-menu-trigger"
      aria-label="관리자 메뉴 열기" aria-expanded={expanded} aria-controls="admin-v1-menu"
      onClick={()=>setExpanded(value=>!value)}>
      <span><small>관리 메뉴 · 현재 화면</small><strong>{currentLabel}</strong></span>
      <ChevronDown size={19} aria-hidden="true"/>
    </button>
    {expanded&&<nav id="admin-v1-menu" ref={menu} className="admin-v1-menu" aria-label="관리자 메뉴">
      {adminRoutes.map(row=><Link key={row.to} to={row.to} aria-current={activePath===row.to?'page':undefined}
        onClick={()=>setExpanded(false)}>{row.label}<span aria-hidden="true">{activePath===row.to?'✓':'›'}</span></Link>)}
    </nav>}
  </div>
}
function useAdminStatus(){
 const account=useAccount()
 return useQuery({queryKey:['service','admin',account.account?.user.userId],queryFn:()=>request<{isAdmin:boolean}>('/service/admin/me',{auth:account.credentials}),enabled:account.ready,retry:false,staleTime:60000})
}
type AdminTab='dashboard'|'tickets'|'notices'|'audit'
export function AdminEntry({tab='dashboard'}:{tab?:AdminTab}){
 const account=useAccount()
 return <AdminScreen key={`${account.account?.user.userId}:${account.credentials?.generation}`} tab={tab}/>
}

function AdminScreen({tab}:{tab:AdminTab}){
 const account=useAccount(),admin=useAdminStatus()
 const [ticketsPage,setTicketsPage]=useState(0)
 const [noticePage,setNoticePage]=useState(0)
 const ticketSize=tab==='dashboard'?20:50
 const tickets=useQuery({
   queryKey:['service','admin','tickets',account.account?.user.userId,account.account?.revision,ticketsPage,ticketSize],
   queryFn:()=>request<TicketPage>('/service/admin/tickets/page?'+new URLSearchParams({
     page:String(ticketsPage),size:String(ticketSize),
   }),{auth:account.credentials}),
   enabled:admin.data?.isAdmin===true&&['dashboard','tickets'].includes(tab),
   retry:false,staleTime:0,refetchOnMount:'always',refetchOnWindowFocus:false,
 })
 const adminScope = [account.account?.user.userId, account.credentials?.generation]
 const notices=useQuery({queryKey:['service','admin','notices',...adminScope,noticePage],queryFn:()=>request<AdminPage<Notice>>('/service/admin/notices/page?page='+noticePage,{auth:account.credentials}),enabled:admin.data?.isAdmin===true&&tab==='notices',retry:false})
 const audits=useQuery({queryKey:['service','admin','audit',...adminScope],queryFn:()=>request<Audit[]>('/service/admin/audit',{auth:account.credentials}),enabled:admin.data?.isAdmin===true&&tab==='audit',retry:false})
 const client=useQueryClient(),[selected,setSelected]=useState<Ticket|null>(null),[status,setStatus]=useState('REVIEWING'),[answer,setAnswer]=useState('')
 const [noticeTitle,setNoticeTitle]=useState(''),[noticeBody,setNoticeBody]=useState(''),[published,setPublished]=useState(false)
 const [editingNotice,setEditingNotice]=useState<Notice|null>(null)
 const [deleteCandidate,setDeleteCandidate]=useState<Notice|null>(null)
 const resetNotice=()=>{setEditingNotice(null);setNoticeTitle('');setNoticeBody('');setPublished(false)}
 const editNotice=(n:Notice)=>{setEditingNotice(n);setNoticeTitle(n.title);setNoticeBody(n.content);setPublished(n.published)}
 const reply=useMutation({mutationFn:()=>request<Ticket>('/service/admin/tickets/'+selected!.id,{auth:account.credentials,method:'PATCH',body:{status,response:answer||null}}),
   onSuccess:()=>{void client.invalidateQueries({queryKey:['service','admin']});setSelected(null)}})
 const saveNotice=useMutation({mutationFn:()=>request<Notice>('/service/admin/notices'+(editingNotice?'/'+editingNotice.id:''),{
   auth:account.credentials,method:editingNotice?'PATCH':'POST',body:{title:noticeTitle.trim(),content:noticeBody.trim(),published}}),
   onSuccess:()=>{void client.invalidateQueries({queryKey:['service','admin','notices']});void client.invalidateQueries({queryKey:['service','notices']});resetNotice()}})
 const removeNotice=useMutation({mutationFn:(id:number)=>request<void>('/service/admin/notices/'+id,{auth:account.credentials,method:'DELETE'}),
   onSuccess:()=>{void client.invalidateQueries({queryKey:['service','admin','notices']});void client.invalidateQueries({queryKey:['service','notices']});if(editingNotice?.id===deleteCandidate?.id)resetNotice();setDeleteCandidate(null)}})
 if(notices.data?.page===noticePage){
   const last=Math.max(0,Math.ceil(notices.data.totalElements/notices.data.size)-1)
   if(noticePage>last)setNoticePage(last)
 }
 if(!account.ready)return <section className="page service-desk-page"><h1>관리자 설정</h1><p>계정 로그인 후 접근할 수 있습니다.</p></section>
 if(admin.isPending)return <Loading/>
 if(admin.error||!admin.data?.isAdmin)return <section className="page service-desk-page"><h1>접근 권한 없음</h1><p>등록된 서비스 관리자 계정만 접근할 수 있습니다.</p><Link to="/" className="button">홈으로</Link></section>
 return <section className="page service-desk-page admin-v1-page"><div className="eyebrow">PARTYSYNC · ADMIN</div><h1>관리자 설정</h1><p className="muted">운영 문의·신고·공지를 관리합니다. 중요 조치는 서버에 기록됩니다.</p><AdminNav/>
 {['dashboard','tickets'].includes(tab)&& <div className="card"><div className="section-head"><h2>{tab==='dashboard'?'최근 문의·신고':'문의·신고 관리'}</h2><button type="button" className="button small"
 disabled={tickets.isFetching} onClick={()=>void tickets.refetch()}>{tickets.isFetching?'확인 중…':'새로고침'}</button></div>
 {tickets.isPending?<Loading/>:tickets.error?<Feedback error={tickets.error}/>:<ul className="desk-list">{tickets.data?.content.map(t=><li key={t.id}><button type="button" onClick={()=>{setSelected(t);setStatus(t.status);setAnswer(t.response||'')}}><div><strong>#{t.id} {t.title}</strong><p className="muted">{ticketKinds[t.kind]} · {date(t.createdAt)}{t.groupId?' · 파티 #'+t.groupId:''}{t.kind==='PRIVACY'&&['RECEIVED','REVIEWING'].includes(t.status)?' · 결과 통지 기준일 '+privacyDue(t.createdAt):''}</p></div><span className="desk-status">{statuses[t.status]||t.status}</span></button></li>)}{!tickets.data?.content.length&&<li>현재 조회된 문의·신고가 없습니다. 다른 계정에서 접수했다면 새로고침하거나 다른 페이지를 확인해 주세요. 계속 비어 있다면 관리자 권한·운영 DB를 점검해야 합니다.</li>}</ul>}
 {tickets.data&&<div className="pagination">
   <button className="button small" type="button" disabled={ticketsPage===0||tickets.isFetching}
     onClick={()=>setTicketsPage(p=>Math.max(0,p-1))}>이전</button>
   <span>{ticketsPage+1}페이지 · 전체 {tickets.data.totalElements}건</span>
   <button className="button small" type="button" disabled={!tickets.data.hasNext||tickets.isFetching}
     onClick={()=>setTicketsPage(p=>p+1)}>다음</button>
 </div>}</div>}
 {selected&&<div className="card desk-form desk-edit-panel" role="region" aria-label="문의 처리"><h2>#{selected.id} {selected.title}</h2><p className="muted small-text">{ticketKinds[selected.kind]}{selected.groupId?' · 파티 #'+selected.groupId:''}{selected.targetType&&selected.targetId?' · '+(reportedTargets[selected.targetType]||selected.targetType)+' #'+selected.targetId:''}</p><p className="desk-content">{selected.content}</p>{selected.kind==='PRIVACY'&&<p className="muted small-text">접수 시각: {date(selected.createdAt)} · 결과 통지 기준일: {privacyDue(selected.createdAt)}. 신원·대상·실제 삭제 및 잔존 데이터 확인 후 완료 처리하세요. 반려할 때는 법적 근거, 사유, 이의제기 방법을 답변에 포함해야 합니다.</p>}<label>상태<select value={status} onChange={e=>setStatus(e.target.value)}>{Object.entries(statuses).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label><label>답변<textarea rows={5} maxLength={4000} value={answer} onChange={e=>setAnswer(e.target.value)}/></label>{reply.error&&<Feedback error={reply.error}/>}<div className="desk-actions"><button className="button" onClick={()=>setSelected(null)}>닫기</button><button className="button primary" disabled={reply.isPending||(selected.kind==='PRIVACY'&&['RESOLVED','REJECTED'].includes(status)&&!answer.trim())} onClick={()=>reply.mutate()}>처리 저장</button></div></div>}
 {tab==='notices'&&<>
  <form className="card desk-form desk-admin-notice-editor" onSubmit={e=>{e.preventDefault();if(!saveNotice.isPending)saveNotice.mutate()}}>
   <div className="section-head"><h2>{editingNotice?'서비스 공지 수정':'서비스 공지 작성'}</h2>
    {editingNotice&&<span className="desk-status">#{editingNotice.id} 수정 중</span>}</div>
   <p className="muted small-text">고객지원 화면에 표시되는 서비스 공지입니다.</p>
   <label>제목<input value={noticeTitle} maxLength={120} required disabled={saveNotice.isPending}
     onChange={e=>setNoticeTitle(e.target.value)} placeholder="공지 제목을 입력하세요"/></label>
   <label>내용<textarea rows={5} maxLength={4000} required disabled={saveNotice.isPending}
     value={noticeBody} onChange={e=>setNoticeBody(e.target.value)} placeholder="공지 내용을 입력하세요"/></label>
   <div className="desk-notice-publish"><label className="desk-notice-publish-option">
     <input type="checkbox" checked={published} disabled={saveNotice.isPending}
       onChange={e=>setPublished(e.target.checked)}/><span>저장 후 즉시 공개</span></label>
     <p className="muted small-text">{published?'공개 상태로 저장하면 고객지원에서 모든 사용자가 확인할 수 있습니다.':'비공개 상태로 저장하면 관리자만 확인할 수 있습니다.'}</p>
   </div>
   {saveNotice.error&&<Feedback error={saveNotice.error}/>}
   <div className="desk-actions">{editingNotice&&<button className="button" type="button" disabled={saveNotice.isPending} onClick={resetNotice}>수정 취소</button>}
     <button className="button primary" disabled={saveNotice.isPending||!noticeTitle.trim()||!noticeBody.trim()}>
       {saveNotice.isPending?'저장 중…':editingNotice?'변경사항 저장':'공지 저장'}</button></div>
  </form>
  <section className="card desk-admin-notice-list" aria-label="등록된 서비스 공지">
    <div className="section-head"><h2>등록된 서비스 공지</h2><span className="muted small-text">최신 등록 순</span></div>
    {notices.isPending?<Loading/>:notices.error?<Feedback error={notices.error} retry={()=>void notices.refetch()}/>:
      !notices.data?.content.length?<p className="muted">등록된 공지가 없습니다.</p>:
      <ul>{notices.data.content.map(n=><li key={n.id}>
        <div className="desk-notice-item-info"><span className={'desk-notice-chip'+(n.published?' published':'')}>{n.published?'공개':'비공개'}</span>
          <strong>{n.title}</strong><small>{date(n.createdAt)}</small></div>
        <div className="desk-notice-item-actions"><button type="button" className="button small" onClick={()=>editNotice(n)}>수정</button>
          <button type="button" className="button small desk-notice-delete" onClick={()=>setDeleteCandidate(n)}>삭제</button></div>
      </li>)}</ul>}
    {notices.data&&<AdminPageNavigation data={notices.data} onMove={setNoticePage} pending={notices.isFetching}/>}
  </section>
  {deleteCandidate&&<Modal title="서비스 공지 삭제" onClose={()=>!removeNotice.isPending&&setDeleteCandidate(null)}>
    <p className="desk-notice-delete-message"><strong>{deleteCandidate.title}</strong> 공지를 삭제하시겠습니까? 삭제한 공지는 복구할 수 없습니다.</p>
    {removeNotice.error&&<Feedback error={removeNotice.error}/>}
    <div className="desk-actions"><button className="button" type="button" disabled={removeNotice.isPending} onClick={()=>setDeleteCandidate(null)}>취소</button>
      <button className="button primary" type="button" disabled={removeNotice.isPending} onClick={()=>removeNotice.mutate(deleteCandidate.id)}>
        {removeNotice.isPending?'삭제 중…':'공지 삭제'}</button></div>
  </Modal>}
 </>}
 {tab==='audit'&&<div className="card"><h2>관리자 조치 기록</h2>{audits.isPending?<Loading/>:audits.error?<Feedback error={audits.error}/>:<ul className="desk-audit">{audits.data?.map(a=><li key={a.id}>{date(a.createdAt)} · {a.action} · {a.detail}</li>)}</ul>}</div>}
 {tab==='dashboard'&&<div className="desk-dashboard-shortcuts"><Link to="/admin/tickets"><ClipboardList/>문의·신고 처리</Link><Link to="/admin/notices"><Megaphone/>서비스 공지</Link><Link to="/admin/audit"><Shield/>조치 기록</Link><Link to="/admin/members"><ClipboardList/>회원 관리</Link></div>}
 </section>
}
export function useServiceAdminMenu(){
 const account=useAccount()
 return useQuery({queryKey:['service','admin-menu',account.account?.user.userId],queryFn:()=>request<{isAdmin:boolean}>('/service/admin/me',{auth:account.credentials}),enabled:account.ready,retry:false,staleTime:60000})
}
