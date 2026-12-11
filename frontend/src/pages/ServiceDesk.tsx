import { useEffect, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUnsaved } from '../hooks/useUnsaved'
import { ArrowLeft, ClipboardList, Megaphone, Shield } from 'lucide-react'
import { supportGroupQuery } from '../features/support/supportContext'
import { SupportEmail } from '../components/SupportEmail'
import { Modal } from '../components/Modal'
import { TargetReportDialog, type ReportTargetType } from '../features/support/TargetReportDialog'
import { request, type AccountCredentials, type Credentials } from '../api/client'
import { useAccount } from '../features/account/AccountAuth'
import { useAuth } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import './serviceDesk.css'

type Ticket = { id:number; kind:'INQUIRY'|'REPORT'|'PRIVACY'; category:string; title:string; content:string; status:string; groupId:number|null; targetType:string|null; targetId:number|null; response:string|null; createdAt:string; updatedAt:string }
type Notice = { id:number; title:string; content:string; published:boolean; createdAt:string }
type Audit = {id:number;action:string;ticketId:number|null;detail:string;createdAt:string}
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
 const groupQuery=supportGroupQuery(useLocation().search)
 const auth=useSupportCredentials(),list=useQuery({queryKey:['support','mine',auth?.token],queryFn:()=>request<Ticket[]>('/service/tickets',{auth}),enabled:!!auth,retry:false})
 const notices=useQuery({queryKey:['service','notices'],queryFn:()=>request<Notice[]>('/service/notices'),retry:false})
 return <section className="page service-desk-page"><div className="eyebrow">SUPPORT</div><h1>문의·신고</h1><p className="muted">서비스 이용 관련 문의와 신고 내역을 확인합니다.</p><SupportNav/>
 {notices.data?.length ? <section className="card"><h2>서비스 공지</h2>{notices.data.map(n=><details key={n.id} className="desk-detail"><summary>{n.title}</summary><p>{n.content}</p></details>)}</section>:null}
 <div className="desk-actions"><Link className="button primary" to={'/support/new'+groupQuery}>문의하기</Link><Link className="button" to={'/support/report'+groupQuery}>신고하기</Link><Link className="button" to={'/support/new'+(groupQuery?groupQuery+'&kind=privacy':'?kind=privacy')}>개인정보 정정·삭제 요청</Link><Link className="button" to={'/help'+groupQuery}>자주 묻는 질문</Link></div>
 <div className="card"><h2>이메일 문의</h2><p className="muted">로그인할 수 없거나 서비스 내 문의를 이용하기 어려운 경우 이메일로 연락할 수 있습니다.</p><SupportEmail/></div>
 {!auth?<div className="card"><h2>로그인 또는 파티 참여가 필요합니다</h2><p className="muted">회원은 로그인하고, 비회원은 참여 중인 파티의 인증정보를 보유해야 문의를 작성하고 답변을 조회할 수 있습니다.</p><Link className="button" to="/login">로그인</Link></div>:
 <div className="card"><h2>내 문의·신고 내역</h2>{list.isPending?<Loading/>:list.error?<Feedback error={list.error} retry={()=>void list.refetch()}/>:list.data?.length?<ul className="desk-list">{list.data.map(t=><li key={t.id}><Link to={'/support/'+t.id+groupQuery}><div><strong>{t.title}</strong><p className="muted">{ticketKinds[t.kind]} · {date(t.createdAt)}</p></div><span className="desk-status">{statuses[t.status]||t.status}</span></Link></li>)}</ul>:<p className="muted">등록된 내역이 없습니다.</p>}</div>}
 </section>
}
export function SupportForm(){
 const [params]=useSearchParams()
 const groupQuery=supportGroupQuery(useLocation().search)
 const auth=useSupportCredentials(),nav=useNavigate(),client=useQueryClient()
 const [kind,setKind]=useState<'INQUIRY'|'PRIVACY'>(params.get('kind')==='privacy'?'PRIVACY':'INQUIRY'),[category,setCategory]=useState('OTHER'),[title,setTitle]=useState(''),[content,setContent]=useState('')
 const [destination,setDestination]=useState<string|null>(null)
 useUnsaved(!destination && (title.length>0 || content.length>0),
   '작성 중인 문의 내용이 저장되지 않았습니다. 이동할까요?')
 useEffect(()=>{if(destination)nav(destination,{replace:true})},[destination,nav])
 const mutation=useMutation({mutationFn:()=>request<Ticket>('/service/tickets',{auth,method:'POST',body:{kind,category:kind==='PRIVACY'?'PRIVACY':category,title:title.trim(),content:content.trim(),...(auth&&'groupId' in auth?{groupId:auth.groupId}:{})}}),
   onSuccess:t=>{void client.invalidateQueries({queryKey:['support','mine']});setDestination('/support/'+t.id+('groupId' in (auth||{}) ? '?groupId='+(auth as Credentials).groupId : ''))}})
 return <><SupportCenter/>{createPortal(<Modal title="문의 작성" onClose={()=>nav('/support'+groupQuery)} className="support-compose-modal">
 <p className="muted">접수 후 내 문의 내역에서 처리 상태와 답변을 확인할 수 있습니다.</p>
 {kind==='PRIVACY'&&<p className="muted small-text">삭제·정정 대상의 파티명, 게시글/댓글/채팅 위치, 작성일과 삭제를 원하는 개인정보 종류를 알려 주세요. 본인 여부를 확인한 뒤 원칙적으로 접수일로부터 10일 이내에 처리 결과 또는 제한 사유와 이의제기 방법을 안내합니다. 회원 탈퇴 후에는 이메일(partysync2@gmail.com)로 문의할 수 있습니다.</p>}
 {!auth?<p className="feedback error">계정 로그인 또는 기존 파티 참여 인증정보가 필요합니다.</p>:
 <form className="desk-form" onSubmit={(e:FormEvent)=>{e.preventDefault();if(!mutation.isPending)mutation.mutate()}}>
 <label>문의 구분<select value={kind} onChange={e=>setKind(e.target.value as 'INQUIRY'|'PRIVACY')}>{kinds.map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label>
 {kind==='INQUIRY'&&<label>문의 유형<select value={category} onChange={e=>setCategory(e.target.value)}>{categories.filter(([v])=>v!=='ABUSE').map(([v,n])=><option value={v} key={v}>{n}</option>)}</select></label>}
 <label>제목<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} placeholder="문의 제목"/></label>
 <label>내용<textarea required rows={8} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)} placeholder="문제 발생 상황과 필요한 도움을 적어 주세요. 비밀번호와 복구 코드는 포함하지 마세요."/></label>
 <p className="muted small-text">비밀번호, 복구 코드, 인증 토큰 등 민감한 인증정보를 입력하지 마세요. 파일 첨부는 지원하지 않습니다.</p>
 {mutation.error&&<Feedback error={mutation.error}/>}<div className="desk-actions"><button className="button" type="button" disabled={mutation.isPending} onClick={()=>nav('/support'+groupQuery)}>취소</button><button className="button primary" disabled={!title.trim()||!content.trim()||mutation.isPending}>{mutation.isPending?'접수 중…':'문의 접수'}</button></div></form>}
 </Modal>,document.body)}</>
}
export function SupportReportForm(){
 const groupQuery=supportGroupQuery(useLocation().search)
 const auth=useSupportCredentials(),nav=useNavigate(),client=useQueryClient()
 const [category,setCategory]=useState<'ABUSE'|'CONTENT'>('ABUSE')
 const [title,setTitle]=useState(''),[content,setContent]=useState('')
 const [destination,setDestination]=useState<string|null>(null)
 useUnsaved(!destination && (title.length>0 || content.length>0),
   '작성 중인 신고 내용이 저장되지 않았습니다. 이동할까요?')
 useEffect(()=>{if(destination)nav(destination,{replace:true})},[destination,nav])
 const partyId=auth && 'groupId' in auth ? auth.groupId : null
 const mutation=useMutation({mutationFn:()=>request<Ticket>('/service/tickets',{auth,method:'POST',body:{
   kind:'REPORT',category,title:title.trim(),content:content.trim(),...(partyId!==null?{groupId:partyId}:{})
  }}),onSuccess:t=>{void client.invalidateQueries({queryKey:['support','mine']});setDestination('/support/'+t.id+(partyId!==null?'?groupId='+partyId:''))}})
 return <><SupportCenter/>{createPortal(<Modal title="일반 신고" onClose={()=>nav('/support'+groupQuery)} className="support-compose-modal">
  <p className="muted">서비스 또는 파티 내 문제를 신고할 수 있습니다. 특정 게시글·댓글·채팅 메시지·파티원은 각 항목의 신고 버튼을 이용하세요.</p>
  {!auth?<div><p role="alert">신고하려면 계정 로그인 또는 참여 중인 파티의 인증정보가 필요합니다.</p><Link className="button" to="/login">로그인</Link></div>:
  <form className="desk-form" onSubmit={e=>{e.preventDefault();if(!mutation.isPending)mutation.mutate()}}>
    {partyId!==null&&<p className="muted small-text">현재 파티의 신고로 접수되며, 다른 파티의 이용 내역과 분리됩니다.</p>}
    <label>신고 유형<select value={category} onChange={e=>setCategory(e.target.value as 'ABUSE'|'CONTENT')}><option value="ABUSE">운영정책 위반·부정 이용</option><option value="CONTENT">콘텐츠 관련 문제</option></select></label>
    <label>신고 제목<input required maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} placeholder="신고 내용을 요약해 주세요."/></label>
    <label>신고 사유 및 설명<textarea required rows={8} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)} placeholder="발생한 상황, 관련 시간, 파티 정보 등을 적어 주세요. 비밀번호·토큰은 적지 마세요."/></label>
    <p className="muted small-text">신고는 운영자가 검토하며 접수만으로 자동 제재되거나 콘텐츠가 삭제되지는 않습니다. 증거 파일 첨부는 지원하지 않습니다.</p>
    {mutation.error&&<Feedback error={mutation.error}/>}
    <div className="desk-actions"><button className="button" type="button" disabled={mutation.isPending} onClick={()=>nav('/support'+groupQuery)}>취소</button><button className="button primary" disabled={mutation.isPending||!title.trim()||!content.trim()}>{mutation.isPending?'접수 중…':'신고 제출'}</button></div>
  </form>}
 </Modal>,document.body)}</>
}
export function SupportDetail(){
 const {id}=useParams(),auth=useSupportCredentials()
 const groupQuery=supportGroupQuery(useLocation().search)
 const q=useQuery({queryKey:['support','detail',id,auth?.token],queryFn:()=>request<Ticket>('/service/tickets/'+id,{auth}),enabled:!!auth && /^\d+$/.test(id||''),retry:false})
 return <section className="page service-desk-page"><SupportNav/><Link className="back-link" to={'/support'+groupQuery}><ArrowLeft size={16}/>문의·신고 목록으로</Link><h1>문의·신고 상세</h1>{q.isPending?<Loading/>:q.error?<Feedback error={q.error} retry={()=>void q.refetch()}/>:q.data&&<article className="card desk-detail-view"><div className="desk-detail-head"><h2>{q.data.title}</h2><span className="desk-status">{statuses[q.data.status]||q.data.status}</span></div><p className="muted">{date(q.data.createdAt)}</p><p className="desk-content">{q.data.content}</p><h3>운영자 답변</h3><p className="desk-content">{q.data.response||'아직 답변이 등록되지 않았습니다.'}</p></article>}</section>
}
export function ReportPage(){
 const {groupId}=useParams(),[params]=useSearchParams(),nav=useNavigate()
 const targetType=params.get('targetType'),targetId=Number(params.get('targetId'))
 const valid=['POST','COMMENT','CHAT','MEMBER'].includes(targetType||'') && Number.isSafeInteger(targetId)&&targetId>0
 const close=()=>nav('/groups/'+groupId)
 return <section className="page service-desk-page">
  {!valid?<div className="card"><h1>신고 대상 확인</h1><p>유효한 신고 대상을 선택해 주세요.</p><Link to={'/groups/'+groupId} className="button">파티로 돌아가기</Link></div>:
  <TargetReportDialog targetType={targetType as ReportTargetType} targetId={targetId} onClose={close}/>}
 </section>
}
export function AdminNav(){return <nav className="service-desk-tabs" aria-label="관리자 메뉴"><Link to="/admin">대시보드</Link><Link to="/admin/tickets">문의·신고</Link><Link to="/admin/members">회원 관리</Link><Link to="/admin/notices">전체 공지</Link><Link to="/admin/audit">조치 기록</Link></nav>}
function useAdminStatus(){
 const account=useAccount()
 return useQuery({queryKey:['service','admin',account.account?.user.userId],queryFn:()=>request<{isAdmin:boolean}>('/service/admin/me',{auth:account.credentials}),enabled:account.ready,retry:false,staleTime:60000})
}
export function AdminEntry({tab='dashboard'}:{tab?:'dashboard'|'tickets'|'notices'|'audit'}){
 const account=useAccount(),admin=useAdminStatus()
 const tickets=useQuery({queryKey:['service','admin','tickets'],queryFn:()=>request<Ticket[]>('/service/admin/tickets',{auth:account.credentials}),enabled:admin.data?.isAdmin===true&&['dashboard','tickets'].includes(tab),retry:false})
 const notices=useQuery({queryKey:['service','admin','notices'],queryFn:()=>request<Notice[]>('/service/admin/notices',{auth:account.credentials}),enabled:admin.data?.isAdmin===true&&tab==='notices',retry:false})
 const audits=useQuery({queryKey:['service','admin','audit'],queryFn:()=>request<Audit[]>('/service/admin/audit',{auth:account.credentials}),enabled:admin.data?.isAdmin===true&&tab==='audit',retry:false})
 const client=useQueryClient(),[selected,setSelected]=useState<Ticket|null>(null),[status,setStatus]=useState('REVIEWING'),[answer,setAnswer]=useState('')
 const [noticeTitle,setNoticeTitle]=useState(''),[noticeBody,setNoticeBody]=useState(''),[published,setPublished]=useState(false)
 const reply=useMutation({mutationFn:()=>request<Ticket>('/service/admin/tickets/'+selected!.id,{auth:account.credentials,method:'PATCH',body:{status,response:answer||null}}),
   onSuccess:()=>{void client.invalidateQueries({queryKey:['service','admin']});setSelected(null)}})
 const addNotice=useMutation({mutationFn:()=>request<Notice>('/service/admin/notices',{auth:account.credentials,method:'POST',body:{title:noticeTitle.trim(),content:noticeBody.trim(),published}}),
   onSuccess:()=>{void client.invalidateQueries({queryKey:['service','admin','notices']});setNoticeTitle('');setNoticeBody('')}})
 if(!account.ready)return <section className="page service-desk-page"><h1>관리자 설정</h1><p>계정 로그인 후 접근할 수 있습니다.</p></section>
 if(admin.isPending)return <Loading/>
 if(admin.error||!admin.data?.isAdmin)return <section className="page service-desk-page"><h1>접근 권한 없음</h1><p>등록된 서비스 관리자 계정만 접근할 수 있습니다.</p><Link to="/" className="button">홈으로</Link></section>
 return <section className="page service-desk-page"><div className="eyebrow">PARTYSYNC · ADMIN</div><h1>관리자 설정</h1><p className="muted">운영 문의·신고·공지를 관리합니다. 중요 조치는 서버에 기록됩니다.</p><AdminNav/>
 {['dashboard','tickets'].includes(tab)&& <div className="card"><h2>{tab==='dashboard'?'최근 문의·신고':'문의·신고 관리'}</h2>
 {tickets.isPending?<Loading/>:tickets.error?<Feedback error={tickets.error}/>:<ul className="desk-list">{tickets.data?.map(t=><li key={t.id}><button type="button" onClick={()=>{setSelected(t);setStatus(t.status);setAnswer(t.response||'')}}><div><strong>#{t.id} {t.title}</strong><p className="muted">{ticketKinds[t.kind]} · {date(t.createdAt)}{t.groupId?' · 파티 #'+t.groupId:''}{t.kind==='PRIVACY'&&['RECEIVED','REVIEWING'].includes(t.status)?' · 결과 통지 기준일 '+privacyDue(t.createdAt):''}</p></div><span className="desk-status">{statuses[t.status]||t.status}</span></button></li>)}{!tickets.data?.length&&<li>접수된 항목이 없습니다.</li>}</ul>}</div>}
 {selected&&<div className="card desk-form desk-edit-panel" role="region" aria-label="문의 처리"><h2>#{selected.id} {selected.title}</h2><p className="muted small-text">{ticketKinds[selected.kind]}{selected.groupId?' · 파티 #'+selected.groupId:''}{selected.targetType&&selected.targetId?' · '+(reportedTargets[selected.targetType]||selected.targetType)+' #'+selected.targetId:''}</p><p className="desk-content">{selected.content}</p>{selected.kind==='PRIVACY'&&<p className="muted small-text">접수 시각: {date(selected.createdAt)} · 결과 통지 기준일: {privacyDue(selected.createdAt)}. 신원·대상·실제 삭제 및 잔존 데이터 확인 후 완료 처리하세요. 반려할 때는 법적 근거, 사유, 이의제기 방법을 답변에 포함해야 합니다.</p>}<label>상태<select value={status} onChange={e=>setStatus(e.target.value)}>{Object.entries(statuses).map(([v,n])=><option key={v} value={v}>{n}</option>)}</select></label><label>답변<textarea rows={5} maxLength={4000} value={answer} onChange={e=>setAnswer(e.target.value)}/></label>{reply.error&&<Feedback error={reply.error}/>}<div className="desk-actions"><button className="button" onClick={()=>setSelected(null)}>닫기</button><button className="button primary" disabled={reply.isPending||(selected.kind==='PRIVACY'&&['RESOLVED','REJECTED'].includes(status)&&!answer.trim())} onClick={()=>reply.mutate()}>처리 저장</button></div></div>}
 {tab==='notices'&&<><form className="card desk-form" onSubmit={e=>{e.preventDefault();addNotice.mutate()}}><h2>전체 공지 작성</h2><label>제목<input value={noticeTitle} maxLength={120} required onChange={e=>setNoticeTitle(e.target.value)}/></label><label>내용<textarea rows={5} maxLength={4000} required value={noticeBody} onChange={e=>setNoticeBody(e.target.value)}/></label><label className="desk-check"><input type="checkbox" checked={published} onChange={e=>setPublished(e.target.checked)}/>즉시 공개</label>{addNotice.error&&<Feedback error={addNotice.error}/>}<button className="button primary" disabled={addNotice.isPending||!noticeTitle.trim()||!noticeBody.trim()}>공지 저장</button></form><div className="card"><h2>등록된 공지</h2>{notices.data?.map(n=><p key={n.id}>{n.published?'공개':'비공개'} · {n.title}</p>)}</div></>}
 {tab==='audit'&&<div className="card"><h2>관리자 조치 기록</h2>{audits.isPending?<Loading/>:audits.error?<Feedback error={audits.error}/>:<ul className="desk-audit">{audits.data?.map(a=><li key={a.id}>{date(a.createdAt)} · {a.action} · {a.detail}</li>)}</ul>}</div>}
 {tab==='dashboard'&&<div className="desk-dashboard-shortcuts"><Link to="/admin/tickets"><ClipboardList/>문의·신고 처리</Link><Link to="/admin/notices"><Megaphone/>전체 공지</Link><Link to="/admin/audit"><Shield/>조치 기록</Link><Link to="/admin/members"><ClipboardList/>회원 관리</Link></div>}
 </section>
}
export function useServiceAdminMenu(){
 const account=useAccount()
 return useQuery({queryKey:['service','admin-menu',account.account?.user.userId],queryFn:()=>request<{isAdmin:boolean}>('/service/admin/me',{auth:account.credentials}),enabled:account.ready,retry:false,staleTime:60000})
}
