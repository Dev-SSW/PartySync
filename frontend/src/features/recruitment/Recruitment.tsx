import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useUnsaved } from '../../hooks/useUnsaved'
import { canPopPwaDetail, isAndroidStandalonePwa, pwaDetailOrigin, pwaReturnPath } from '../pwa/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CalendarDays, CalendarPlus, Clock3, UsersRound, CheckCircle2, XCircle, HelpCircle } from 'lucide-react'
import { recruitmentApi, type Recruitment, type RecruitmentInput, type RecruitmentResponse } from './api'
import { api, ApiError } from '../../api/client'
import { useGroupSession } from '../member/Auth'
import { Feedback, Loading } from '../../components/Feedback'
import { Modal } from '../../components/Modal'
import { VotingDeadline } from '../../components/VotingDeadline'
import { DateTimeFields, deadlineMaximum, deadlineMinimum, fiveMinutes, seoulDateTime } from '../../components/DateTimeFields'
import { RecruitmentProgress } from './RecruitmentProgress'
import { deadlineRemaining, useDeadlineClock } from '../../hooks/useDeadlineClock'
import { FullRecruitmentNotice, RecruitmentStatus } from './RecruitmentStatus'

const dateLabel = (value: string) =>
  new Date(value).toLocaleString('ko-KR', {
    timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  })
const responseClass: Record<RecruitmentResponse, string> = {
  PARTICIPATING: 'attending', DECLINED: 'declined', UNDECIDED: 'undecided',
}
const responseLabel: Record<RecruitmentResponse, string> = {
  PARTICIPATING: '참여', DECLINED: '불참', UNDECIDED: '미정',
}
function toLocalDateTime(value: string) {
  if (!value) return ''
  return new Date(value).toLocaleString('sv-SE', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).replace(' ', 'T').slice(0, 16)
}
function toIso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return ''
  const result = new Date(value + ':00+09:00')
  return Number.isNaN(result.getTime()) ? '' : result.toISOString()
}
function recruitmentRefreshDelay(item?: Recruitment) {
  if (!item || item.status === 'CLOSED') return false
  const remaining = Date.parse(item.responseDeadline) - Date.now()
  if (!Number.isFinite(remaining)) return false
  return remaining <= 0 ? 5000 : Math.min(2147483000, Math.max(100, remaining + 100))
}

function RecruitmentFacts({item,now}: {item: Recruitment; now: number}) {
  return <div className="recruitment-facts">
    {item.recruitmentType !== 'INSTANT' && <div><strong>모임 날짜</strong><span>{dateLabel(item.startsAt)}</span></div>}
    <div><strong>응답 마감</strong><span>{dateLabel(item.responseDeadline)}{item.status !== 'CLOSED' && ' · ' + deadlineRemaining(item.responseDeadline,now)}</span></div>
    <div><strong>참여 현황</strong><RecruitmentProgress item={item}/><span>남은 자리 {item.availableSeats}명</span></div>
  </div>
}

function RecruitmentResults({item}: {item: Recruitment}) {
  return <div className="recruitment-response-overview" aria-label="모임 응답 현황">
    <h3>파티원 응답 현황</h3>
    <div className="recruitment-results">
      {(['PARTICIPATING','DECLINED','UNDECIDED'] as const).map(value=>{
        const members = item.responseMembers?.[value] ?? (value==='PARTICIPATING'?item.participants:[])
        const count = item.responseCounts?.[value] ?? (value==='PARTICIPATING'?item.participatingCount:0)
        return <section className={'recruitment-response-section ' + responseClass[value]} key={value}>
          <strong>{responseLabel[value]} · {count}명</strong>
          <div className="recruitment-participants">
            {members.map(member=><span className="recruitment-person" key={member.memberId}>{member.nickname}</span>)}
            {item.status==='CLOSED' && count > members.length && <span className="muted small-text">탈퇴 등으로 표시되지 않는 응답 {count-members.length}명</span>}
            {!members.length && count===0 && <span className="muted small-text">응답한 파티원이 없습니다.</span>}
          </div>
        </section>
      })}
    </div>
  </div>
}

function queryPrefix(key: readonly unknown[]) { return [...key, 'recruitments'] }
let savedListScroll:{key:string;y:number}|null=null
function RecruitmentCard({ item, base, now, upcoming }: { item: Recruitment; base: string; now: number; upcoming: boolean }) {
  const location = useLocation()
  return <li className="card recruitment-card" data-recruitment-status={item.status}><Link to={base + '/recruitments/' + item.recruitmentId}
    onClick={()=>{savedListScroll={key:location.pathname+location.search,y:window.scrollY}}}
    state={{recruitmentListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}>
    <div className="recruitment-title-row recruitment-card-heading"><strong>{item.title}</strong><RecruitmentStatus item={item} capacityOnly={upcoming}/></div>
    <div className="recruitment-card-meta">
      <span><UsersRound size={16} aria-hidden="true" /><strong>{item.participatingCount}/{item.capacity}명 참여</strong></span>
      <span><Clock3 size={16} aria-hidden="true" />{item.status === 'CLOSED' ? '마감 ' + dateLabel(item.responseDeadline) : deadlineRemaining(item.responseDeadline,now)}</span>
      <span><CalendarDays size={16} aria-hidden="true" />시작 {dateLabel(item.startsAt)}</span>
    </div>
    {item.description && <p className="muted">{item.description}</p>}
    <div className="recruitment-card-foot"><span>작성자 {item.authorNickname}</span>
      <span>{item.myResponse ? '내 응답: ' + responseLabel[item.myResponse] : '아직 응답하지 않음'}</span></div>
  </Link></li>
}

/** Displayed within the existing calendar tab, without changing availability rules. */
export function RecruitmentList() {
  const now = useDeadlineClock()
  const { session, key } = useGroupSession(), client = useQueryClient()
  const location = useLocation()
  const [params,setParams]=useSearchParams()
  const raw=params.get('status')
  const filter=raw==='UPCOMING'||raw==='PAST'?raw:'OPEN'
  const number=Number(params.get('page')||0)
  const page=Number.isSafeInteger(number)&&number>=0&&number<=1000000?number:0
  function switchList(next:'OPEN'|'UPCOMING'|'PAST',nextPage=0) {
    const p=new URLSearchParams(params);p.set('view','recruitment')
    if(next==='OPEN')p.delete('status');else p.set('status',next)
    if(nextPage)p.set('page',String(nextPage));else p.delete('page')
    setParams(p,{replace:true,state:location.state})
  }
  const base = '/groups/' + session!.groupId
  const query = useQuery({
    queryKey: [...queryPrefix(key), filter, page],
    queryFn: () => recruitmentApi.list(session!, filter, page),
  })
  useEffect(()=>{
    if(!query.data||savedListScroll?.key!==location.pathname+location.search)return
    const y=savedListScroll.y;savedListScroll=null
    if(y>0)window.scrollTo(0,y)
  },[query.data,location.pathname,location.search])
  return <section className="recruitment-workspace" aria-label="모임 모집 투표">
    <div className="recruitment-toolbar">
      <div><h2>모임 모집·참여 투표</h2>
        <p className="muted">가능 시간을 등록하지 않아도 누구나 모임에 응답할 수 있어요.</p></div>
      <Link className="button primary" to={base + '/recruitments/new'} state={{recruitmentListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><CalendarPlus size={18} />모임 모집</Link>
    </div>
    <div className="recruitment-tabs" role="group" aria-label="모임 모집 상태">
      <button type="button" className={filter === 'OPEN' ? 'active' : ''} aria-pressed={filter === 'OPEN'} onClick={() => switchList('OPEN')}>진행 모임 투표</button>
      <button type="button" className={filter === 'UPCOMING' ? 'active' : ''} aria-pressed={filter === 'UPCOMING'} onClick={()=>switchList('UPCOMING')}>다가오는 모임</button>
      <button type="button" className={filter === 'PAST' ? 'active' : ''} aria-pressed={filter === 'PAST'} onClick={()=>switchList('PAST')}>지난 모임</button>
      <button type="button" className="button small" onClick={() => void client.invalidateQueries({ queryKey: queryPrefix(key) })}>새로고침</button>
    </div>
    {query.isPending && <Loading />}
    {query.error && <Feedback error={query.error} retry={() => void query.refetch()} />}
    {query.data && <>
      {query.data.content.length ?
        <ul className="recruitment-list">{query.data.content.map(item => <RecruitmentCard key={item.recruitmentId} item={item} base={base} now={now} upcoming={filter === 'UPCOMING'}/>)}</ul> :
        <div className="card recruitment-empty">{filter === 'OPEN' ? '현재 모집 중인 모임이 없습니다.' : filter==='UPCOMING'?'다가오는 모임이 없습니다.':'지난 모임이 없습니다.'}</div>}
      <div className="recruitment-pagination">
        <button className="button small" disabled={page === 0} onClick={() => switchList(filter,page-1)}>이전</button>
        <span>{page + 1}페이지 · 총 {query.data.totalElements}개</span>
        <button className="button small" disabled={!query.data.hasNext} onClick={() => switchList(filter,page+1)}>다음</button>
      </div>
    </>}
  </section>
}

export function RecruitmentDetail() {
  const now = useDeadlineClock()
  const { session, me, key } = useGroupSession()
  const id = Number(useParams().id)
  const client = useQueryClient(), navigate = useNavigate(), location = useLocation()
  const base = '/groups/' + session!.groupId
  const fromBoard = (location.state as {fromBoard?:boolean} | null)?.fromBoard===true
  const fromHome = (location.state as {fromHome?:boolean} | null)?.fromHome===true
  const boardListSearch = (location.state as {postListSearch?:unknown} | null)?.postListSearch
  const boardBack = base+'/posts'+(typeof boardListSearch==='string' && boardListSearch.startsWith('?') &&
    boardListSearch.length<1000 ? boardListSearch : '')
  const listSearch=(location.state as {recruitmentListSearch?:unknown}|null)?.recruitmentListSearch
  const backPath = fromBoard ? boardBack : fromHome ? base : typeof listSearch==='string'&&listSearch.startsWith('?view=recruitment')?base+listSearch:base
  const listKey = queryPrefix(key), itemKey = [...listKey, 'detail', id]
  const query = useQuery({
    queryKey: itemKey, queryFn: () => recruitmentApi.get(session!, id),
    enabled: Number.isSafeInteger(id) && id > 0,
    refetchInterval: query => recruitmentRefreshDelay(query.state.data),
  })
  const vote = useMutation({
    mutationFn: (value: RecruitmentResponse) => recruitmentApi.vote(session!, id, value),
    onSuccess: data => { client.setQueryData(itemKey, data); void client.invalidateQueries({ queryKey: listKey }) },
    onError: error => { if(error instanceof ApiError && error.status===409) void client.invalidateQueries({queryKey:listKey}) },
  })
  const close = useMutation({
    mutationFn: () => recruitmentApi.close(session!, id),
    onSuccess: () => client.invalidateQueries({ queryKey: listKey }),
  })
  const confirm = useMutation({
    mutationFn: () => recruitmentApi.confirm(session!, id),
    onSuccess: data => { client.setQueryData(itemKey,data); void client.invalidateQueries({queryKey:listKey}) },
  })
  const remove = useMutation({
    mutationFn: () => recruitmentApi.delete(session!, id),
    onSuccess: () => { void client.invalidateQueries({ queryKey: listKey }); navigate(backPath, { replace: true }) },
  })
  if (!Number.isSafeInteger(id) || id < 1) return <p role="alert">잘못된 모집 주소입니다.</p>
  if (query.isPending) return <Loading />
  if (query.error) return <section className="page"><Feedback error={query.error} retry={() => void query.refetch()} /></section>
  const item = query.data
  const canManage = item.authorMemberId === me.data!.memberId || me.data!.role === 'OWNER'
  const own = item.authorMemberId === me.data!.memberId
  const instant=item.recruitmentType==='INSTANT'
  const detailBack=instant?base:backPath
  const locked = item.status === 'CLOSED'
  const managing = confirm.isPending || close.isPending || remove.isPending
  const actionPending = managing || vote.isPending
  return <section className="page recruitment-detail-page">
    <Link className="back-link" to={detailBack}
      replace={isAndroidStandalonePwa() && !canPopPwaDetail(location, detailBack)}
      onClick={event=>{
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (canPopPwaDetail(location, detailBack)) {
        event.preventDefault(); navigate(-1)
      }
    }}><ArrowLeft size={17}/>{fromBoard?'게시판 목록':(detailBack===base)?'파티 홈':'모임 목록'}</Link>
    <article className="card recruitment-detail-card" data-recruitment-status={item.status}>
      <header>
        <div className="recruitment-detail-head">
          <div className="recruitment-title-row"><h1>{item.title}</h1>{item.status === 'CLOSED' && item.closeReason !== 'CONFIRMED' && item.participatingCount >= item.capacity && <RecruitmentStatus item={item} capacityOnly/>}<RecruitmentStatus item={item}/></div>
          <span>작성자 {item.authorNickname}</span>
        </div>
        <p className="recruitment-body">{item.description || '모임 상세 안내가 없습니다.'}</p>
        <RecruitmentFacts item={item} now={now} />
      </header>
      <section className="recruitment-detail-section" aria-labelledby="recruitment-participation">
        {item.status === 'FULL' && <FullRecruitmentNotice/>}
        <h2 id="recruitment-participation">{locked?'최종 결과':'참여 여부 선택'}</h2>
        {!locked && <p className="muted">언제든 마감 전까지 변경할 수 있습니다. 선착순으로 정원을 채웁니다.</p>}
        {!locked && (!instant||!own) && <div className="recruitment-vote-actions">
          {(['PARTICIPATING', 'DECLINED', 'UNDECIDED'] as const).filter(value=>!instant||value!=='UNDECIDED').map(value =>
            <button type="button" className={'recruitment-vote-button ' + responseClass[value] + ' ' + (item.myResponse === value ? 'selected' : '')}
              key={value} aria-pressed={item.myResponse === value}
              aria-label={responseLabel[value] + (item.myResponse === value ? ' (선택됨)' : '')}
              disabled={locked || actionPending ||
                (value === 'PARTICIPATING' && item.status === 'FULL' && item.myResponse !== 'PARTICIPATING')}
              onClick={() => vote.mutate(value)}>
              {value === 'PARTICIPATING' ? <CheckCircle2 size={19}/> : value === 'DECLINED' ? <XCircle size={19}/> : <HelpCircle size={19}/>}
              {instant?(value==='PARTICIPATING'?'합류':'참여 취소'):responseLabel[value]}
            </button>)}
        </div>}
        {vote.error && <Feedback error={vote.error} />}
        {vote.isSuccess && <p className="feedback success" role="status">응답이 저장되었습니다.</p>}
        {locked && <p className="feedback">응답 기간이 종료됐습니다.</p>}
        <RecruitmentResults item={item}/>
      </section>
      {canManage && (!instant || !locked) && <section className="recruitment-detail-section" aria-labelledby="recruitment-management">
        <h2 id="recruitment-management">모임 관리</h2>
        <div className={'recruitment-manage-actions' + (!instant && !locked ? ' recruitment-manage-actions--planned' : '')}>
          {canManage && !locked && <button type="button" className="button primary" disabled={actionPending}
            onClick={() => { if (window.confirm('현재 참여 인원으로 모임을 확정하고 투표를 마감할까요?')) confirm.mutate() }}>모임 확정</button>}
          {canManage && !locked && <button type="button" className={instant ? 'button' : 'button primary'} disabled={actionPending}
            onClick={() => { if (window.confirm(instant?'즉석 모집을 중단할까요?':'이 모임의 참여 응답을 마감할까요?')) close.mutate() }}>{instant?'모집 중단':'투표 마감'}</button>}
          {own && !locked && !instant && (actionPending ? <button type="button" className="button" disabled>모임 수정</button> : <Link className="button" to={base + '/recruitments/' + id + '/edit'}
            state={{fromHome,fromBoard,postListSearch:boardListSearch,recruitmentListSearch:listSearch,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}>모임 수정</Link>)}
          {canManage && !instant && <button type="button" className="button danger" disabled={actionPending}
            onClick={() => { if (window.confirm('모임과 참여 응답을 모두 삭제할까요?')) remove.mutate() }}>모임 삭제</button>}
        </div>
        {close.error && <Feedback error={close.error} />}
        {confirm.error && <Feedback error={confirm.error} />}
        {remove.error && <Feedback error={remove.error} />}
      </section>}
    </article>
  </section>
}


/** Start a meeting vote directly from the selected calendar date. */

export function RecruitmentCreateModal({ selectedDate, onClose, historyManaged = false, listOnly=false, initialSelection=null }: {
  selectedDate: string; onClose: () => void; historyManaged?: boolean; listOnly?:boolean; initialSelection?:number|null
}) {
  const {session, me, key}=useGroupSession()
  const client=useQueryClient()
  const [tab,setTab]=useState<'list'|'create'>('list')
  const [createDirty,setCreateDirty]=useState(false)
  function leaveCreate(action: () => void) {
    if (tab==='create' && createDirty &&
        !window.confirm('작성 중인 모임 모집 내용이 저장되지 않았습니다. 이동할까요?')) return
    setCreateDirty(false)
    action()
  }
  const [page,setPage]=useState(0)
  const [selectedId,setSelectedId]=useState<number | null>(initialSelection)
  const now = useDeadlineClock()
  const datePolls=useQuery({
    queryKey:[...key,'recruitments','by-date',selectedDate,page,listOnly],
    queryFn:async()=>{
      if (!listOnly) return recruitmentApi.byDate(session!,selectedDate,page)
      const [day] = await recruitmentApi.calendar(session!,selectedDate,selectedDate)
      const content = day?.meetings ?? []
      return { content, page:0, size:content.length, totalElements:content.length, hasNext:false }
    },
    enabled:tab==='list',
  })
  const detail=useQuery({
    queryKey:[...key,'recruitments','detail',selectedId],
    queryFn:()=>recruitmentApi.get(session!,selectedId!),
    enabled:selectedId!==null,
    refetchInterval: query => recruitmentRefreshDelay(query.state.data),
  })
  function refreshSelection(id:number) {
    return client.invalidateQueries({queryKey:queryPrefix(key),
      predicate:query=>query.queryKey.at(-2)!=='detail'||query.queryKey.at(-1)===id})
  }
  const response=useMutation({
    mutationFn:({id,value}:{id:number;value:RecruitmentResponse})=>recruitmentApi.vote(session!,id,value),
    onSuccess:data=>{
      client.setQueryData([...key,'recruitments','detail',data.recruitmentId],data)
      void refreshSelection(data.recruitmentId)
    },
  })
  const finish=useMutation({
    mutationFn:async ({id,confirm}:{id:number;confirm:boolean})=> {
      if(confirm) await recruitmentApi.confirm(session!,id)
      else await recruitmentApi.close(session!,id)
    },
    onSuccess:(_,value)=>{
      void refreshSelection(value.id)
    },
  })
  const parts=selectedDate.split('-')
  const dayLabel=Number(parts[1])+'월 '+Number(parts[2])+'일'
  const item=detail.data
  const canManage=item && (item.authorMemberId===me.data?.memberId || me.data?.role==='OWNER')
  const dateList = <div className="recruitment-day-list">
          {datePolls.isPending&&<Loading/>}
          {datePolls.error&&<Feedback error={datePolls.error} retry={()=>void datePolls.refetch()}/>}
          {datePolls.data&&<>
            {datePolls.data.content.length?<ul>{datePolls.data.content.map(poll=><li key={poll.recruitmentId}>
              <button type="button" data-recruitment-status={poll.status} aria-pressed={selectedId===poll.recruitmentId} onClick={()=>setSelectedId(poll.recruitmentId)}>
                <span className="recruitment-title-row"><strong>{poll.title}</strong><RecruitmentStatus item={poll} capacityOnly={listOnly}/></span>
                <span className="recruitment-day-meta">{dateLabel(poll.startsAt)}{!listOnly && ` · ${poll.participatingCount}/${poll.capacity}명`}</span>
              </button>
            </li>)}</ul>:<p className="recruitment-day-empty">아직 이 날짜에 등록된 모임 투표가 없습니다.</p>}
            {datePolls.data.totalElements>datePolls.data.size&&<div className="recruitment-date-pagination">
              <button type="button" className="button small" disabled={page===0} onClick={()=>setPage(v=>v-1)}>이전</button>
              <span>{page+1}페이지 · 총 {datePolls.data.totalElements}개</span>
              <button type="button" className="button small" disabled={!datePolls.data.hasNext} onClick={()=>setPage(v=>v+1)}>다음</button>
            </div>}
          </>}
          {!listOnly&&<Link className="button" to={'/groups/'+session!.groupId+'?view=recruitment'}>전체 모임 목록 보기</Link>}
          {!listOnly&&<button type="button" className="button primary" onClick={()=>{setSelectedId(null);setTab('create')}}>
            <CalendarPlus size={17}/>이 날짜에 새 모임 투표</button>}
        </div>
  return <Modal historyManaged={historyManaged} title={dayLabel+' 모임 투표'} onClose={historyManaged ? onClose : () => leaveCreate(onClose)} className="recruitment-date-modal">
    <div className={'recruitment-date-layout '+(selectedId!==null?'has-selection':'')}>
    {tab==='list'&&selectedId!==null&&<aside className="recruitment-date-sidebar" aria-label="선택 날짜 모임 목록"><h3>{dayLabel} 모임</h3>{dateList}</aside>}
    {selectedId!==null ? <div className="recruitment-modal-detail" data-recruitment-status={item?.status}>
      <button type="button" className="button small" onClick={()=>setSelectedId(null)}>
        <ArrowLeft size={15}/>이 날짜 모임으로
      </button>
      {detail.isPending&&<Loading/>}
      {detail.error&&<Feedback error={detail.error} retry={()=>void detail.refetch()}/>}
      {item&&<>
        <div className="recruitment-detail-head">
          <div className="recruitment-title-row"><h3>{item.title}</h3>{item.status === 'CLOSED' && item.closeReason !== 'CONFIRMED' && item.participatingCount >= item.capacity && <RecruitmentStatus item={item} capacityOnly/>}<RecruitmentStatus item={item}/></div>
          <span>작성자 {item.authorNickname}</span>
        </div>
        {!listOnly&&<Link className="button small" to={'/groups/'+session!.groupId+'/recruitments/'+item.recruitmentId}>모임 상세 페이지로 이동</Link>}
        <p className="recruitment-body">{item.description||'모임 상세 안내가 없습니다.'}</p>
        <RecruitmentFacts item={item} now={now} />
        <h4>{item.status==='CLOSED'?'최종 결과':'내 참여 여부'}</h4>
        {item.status!=='CLOSED' && <div className="recruitment-vote-actions">
          {(['PARTICIPATING','DECLINED','UNDECIDED'] as const).map(value=>
            <button type="button" key={value}
              className={'recruitment-vote-button '+responseClass[value]+' '+(item.myResponse===value?'selected':'')}
              disabled={finish.isPending||response.isPending||
                (value==='PARTICIPATING'&&item.status==='FULL'&&item.myResponse!=='PARTICIPATING')}
              onClick={()=>response.mutate({id:item.recruitmentId,value})}>
              {value==='PARTICIPATING'?<CheckCircle2 size={17}/>:value==='DECLINED'?<XCircle size={17}/>:<HelpCircle size={17}/>}
              {responseLabel[value]}
            </button>)}
        </div>}
        {item.status==='FULL'&&<FullRecruitmentNotice/>}
        {item.status==='CLOSED'&&<p className="muted small-text">응답이 종료되어 최종 결과를 확인할 수 있습니다.</p>}
        {response.variables?.id===item.recruitmentId&&response.error&&<Feedback error={response.error}/>}
        {response.variables?.id===item.recruitmentId&&response.isSuccess&&<p className="feedback success" role="status">응답이 저장되었습니다.</p>}
        <RecruitmentResults item={item}/>
        {canManage&&item.status!=='CLOSED'&&<div className="actions">
          <button type="button" className="button primary" disabled={finish.isPending || response.isPending} onClick={()=>{
            if(window.confirm('현재 참여 인원으로 모임을 확정하고 투표를 마감할까요?'))finish.mutate({id:item.recruitmentId,confirm:true})
          }}>모임 확정</button>
          <button type="button" className="button danger"
          disabled={finish.isPending || response.isPending} onClick={()=>{
            if(window.confirm('이 모임 투표를 종료할까요? 종료 후에는 응답을 변경할 수 없습니다.'))finish.mutate({id:item.recruitmentId,confirm:false})
          }}>투표 마감</button></div>}
        {finish.variables?.id===item.recruitmentId&&finish.error&&<Feedback error={finish.error}/>}
      </>}
    </div>:<>
      {!listOnly&&<div className="recruitment-date-tabs" role="group" aria-label="선택 날짜 모임 투표">
        <button type="button" className={tab==='list'?'active':''} onClick={()=>leaveCreate(()=>setTab('list'))}>이 날짜 모임</button>
        <button type="button" className={tab==='create'?'active':''} onClick={()=>{setSelectedId(null);setTab('create')}}>새 모임 만들기</button>
      </div>}
      {tab==='create'
        ? <RecruitmentForm embedded initialDate={selectedDate}
            onDraftChange={setCreateDirty}
            onClose={()=>leaveCreate(()=>setTab('list'))}
            onCreated={id=>{setCreateDirty(false);setTab('list');setSelectedId(id)}}/>
        : dateList}
    </>}
    </div>
  </Modal>
}

const twoHours = 2 * 3_600_000

function proposedDeadline(startValue: string): string {
  const now = Date.now()
  const startTime = Date.parse(startValue + ':00+09:00')
  if (!Number.isFinite(startTime)) return ''
  const deadline = Math.floor(Math.min(now + 3 * 86_400_000, startTime - twoHours) / fiveMinutes) * fiveMinutes
  return deadline >= deadlineMinimum(now) ? seoulDateTime(deadline) : ''
}

function defaultRecruitmentTime(day: string | undefined, hour: number) {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return ''
  const result = day + 'T' + String(hour).padStart(2,'0') + ':00'
  return result
}

export function RecruitmentForm({ editing = false, embedded = false, initialDate, initialHour, onClose, onCreated, onDraftChange }: {
  editing?: boolean; embedded?: boolean; initialDate?: string; initialHour?: number; onClose?: () => void
  onCreated?: (id: number) => void; onDraftChange?: (dirty: boolean) => void
}) {
  const { session, me, key } = useGroupSession()
  const id = Number(useParams().id)
  const navigate = useNavigate(), client = useQueryClient(), location = useLocation()
  const [title, setTitle] = useState(''), [description, setDescription] = useState('')
  const [startsAt, setStartsAt] = useState(() => defaultRecruitmentTime(initialDate,initialHour ?? 19))
  const [deadline, setDeadline] = useState(() => proposedDeadline(defaultRecruitmentTime(initialDate,initialHour ?? 19)))
  const [customDeadline, setCustomDeadline] = useState(false)
  const [capacity, setCapacity] = useState(5)
  const capacityTouched = useRef(false)
  const capacityInitialized = useRef(false)
  const partyMembers = useQuery({
    queryKey:[...key,'members'], queryFn:()=>api.members(session!), enabled:!editing,staleTime:30000,
  })
  const [error, setError] = useState('')
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const initialDraft = useRef({ startsAt, deadline, capacity, customDeadline })
  useEffect(() => {
    if (editing || capacityTouched.current || capacityInitialized.current || !partyMembers.data) return
    capacityInitialized.current=true
    const groupSize=Math.max(1,Math.min(100,partyMembers.data.length))
    setCapacity(groupSize)
    initialDraft.current.capacity=groupSize
  },[editing,partyMembers.data])
  const [savedDestination, setSavedDestination] = useState<string | null>(null)
  const submittedInput = useRef<RecruitmentInput | null>(null)
  // Keep the first loaded version as the edit baseline; background refetches must
  // never replace user input or silently advance optimistic concurrency.
  const [editBaseline, setEditBaseline] = useState<Recruitment | null>(null)
  const initializedEdit = useRef<string | null>(null)
  const detail = useQuery({
    queryKey: [...queryPrefix(key), 'detail', id],
    queryFn: () => recruitmentApi.get(session!, id),
    enabled: editing && Number.isSafeInteger(id) && id > 0,
  })
  useEffect(() => {
    if (!editing || !detail.data) return
    const editKey = String(session?.groupId) + ':' + id
    if (initializedEdit.current === editKey) return
    initializedEdit.current = editKey
    setEditBaseline(detail.data)
    setTitle(detail.data.title)
    setDescription(detail.data.description)
    setStartsAt(toLocalDateTime(detail.data.startsAt))
    setDeadline(toLocalDateTime(detail.data.responseDeadline))
    setCapacity(detail.data.capacity)
  }, [editing, detail.data, id, session?.groupId])
  const updateId = () => {
    if (!editing) {
      setRequestId(crypto.randomUUID())
      submittedInput.current = null
    }
  }
  const submit = useMutation({
    mutationFn: (input: RecruitmentInput) => editing
      ? recruitmentApi.edit(session!, id, input, editBaseline!.version)
      : recruitmentApi.create(session!, input, requestId),
    // Refresh server data even if the form is closed before the response arrives.
    onSuccess: () => { void client.invalidateQueries({ queryKey: queryPrefix(key) }) },
  })
  const base = '/groups/' + session!.groupId
  const editingDirty = editing && !!editBaseline && (
    title !== editBaseline.title || description !== editBaseline.description ||
    startsAt !== toLocalDateTime(editBaseline.startsAt) ||
    deadline !== toLocalDateTime(editBaseline.responseDeadline) || capacity !== editBaseline.capacity
  )
  const creatingDirty = !editing && (
    title.length > 0 || description.length > 0 ||
    startsAt !== initialDraft.current.startsAt || deadline !== initialDraft.current.deadline ||
    customDeadline !== initialDraft.current.customDeadline
  )
  useUnsaved(!savedDestination && !submit.isSuccess && (editingDirty || creatingDirty),
    '작성 중인 모임 모집 내용이 저장되지 않았습니다. 이동할까요?')
  useEffect(() => {
    if (embedded) onDraftChange?.(!submit.isSuccess && (editingDirty || creatingDirty))
  }, [embedded, onDraftChange, editingDirty, creatingDirty, submit.isSuccess])
  const saveNavigationStarted = useRef(false)
  const returnPath = pwaReturnPath(location, editing ? base + '/recruitments/' + id : typeof (location.state as {recruitmentListSearch?:unknown}|null)?.recruitmentListSearch==='string' ? base+(location.state as {recruitmentListSearch:string}).recruitmentListSearch : base)
  const popParent = canPopPwaDetail(location, returnPath)
  useEffect(() => {
    if (!savedDestination || saveNavigationStarted.current) return
    saveNavigationStarted.current = true
    if (editing && popParent) navigate(-1)
    else navigate(savedDestination, { replace: true, state: location.state })
  }, [savedDestination, navigate, editing, popParent, location.state])
  const returnOptions = { replace: isAndroidStandalonePwa() && !popParent,
    onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (popParent) { event.preventDefault(); navigate(-1) }
    } }
  const latestDeadline = Date.parse(startsAt + ':00+09:00') - twoHours

  function save(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const start = toIso(startsAt)
    const end = editing || customDeadline ? toIso(deadline)
      : submittedInput.current?.responseDeadline ?? toIso(proposedDeadline(startsAt))
    const now = Date.now()
    const scheduleChanged = !editing || !editBaseline ||
      startsAt !== toLocalDateTime(editBaseline.startsAt) || deadline !== toLocalDateTime(editBaseline.responseDeadline)
    if (scheduleChanged && start && (Date.parse(start) < deadlineMinimum(now) + twoHours ||
        (end && (Date.parse(end) < deadlineMinimum(now) || Date.parse(end) > Date.parse(start) - twoHours || Date.parse(end) > deadlineMaximum(now))))) {
      setError('응답 마감은 지금부터 2시간 이상 7일 이내이며 모임 시작 2시간 전까지여야 합니다.')
      return
    }
    if (!title.trim() || title.trim().length > 200 || description.length > 2000 ||
      capacity < 1 || capacity > 100 || !Number.isSafeInteger(capacity) ||
      !start || !end || Date.parse(start) <= Date.now() || Date.parse(end) <= Date.now() ||
      Date.parse(end) > Date.parse(start)) {
      setError('제목·정원·모임 시작·마감 시각을 확인해 주세요. 모두 미래 시각이어야 합니다.')
      return
    }
    setError('')
    if (!submit.isPending) {
      const input = { title: title.trim(), description, startsAt: start, responseDeadline: end, capacity }
      // A lost POST response must be retried with the original fingerprint.
      // Editing any field resets both the payload and its idempotency key.
      if (!editing) {
        submittedInput.current ??= input
        setDeadline(toLocalDateTime(submittedInput.current.responseDeadline))
      }
      submit.mutate(editing ? input : submittedInput.current!, {
        // Per-call callbacks run only while this mutation observer is mounted.
        // A previous form must not close or navigate a newly opened form.
        onSuccess: data => {
          if (embedded && onCreated) onCreated(data.recruitmentId)
          else if (embedded) onClose?.()
          else setSavedDestination('/groups/' + session!.groupId + '/recruitments/' + data.recruitmentId)
        },
      })
    }
  }
  if (editing && (!Number.isSafeInteger(id) || id < 1)) return <p role="alert">잘못된 모집 주소입니다.</p>
  // An initial GET error must be actionable, even when no edit baseline exists.
  // Later background-refetch failures must not unmount an already edited form.
  const hasCurrentEditBaseline = !!editBaseline &&
    initializedEdit.current === String(session?.groupId) + ':' + id
  if (editing && !hasCurrentEditBaseline && detail.error)
    return <div className="page"><Feedback error={detail.error} retry={() => void detail.refetch()}/></div>
  if (editing && !hasCurrentEditBaseline) return <Loading />
  if (editing && editBaseline!.authorMemberId !== me.data!.memberId)
    return <p role="alert">작성자만 수정할 수 있습니다.</p>
  return <section className={embedded ? 'recruitment-form-page recruitment-embedded-form' : 'page recruitment-form-page'}>
    {!embedded && <Link className="back-link" to={returnPath} {...returnOptions}><ArrowLeft size={17}/>모임으로 돌아가기</Link>}
    {!embedded && <h1>{editing ? '모임 모집 수정' : '새 모임 모집'}</h1>}
    <p className="muted recruitment-form-intro">참여 가능한 시간을 등록하지 않은 파티원도 응답할 수 있습니다.</p>
    <form className="card recruitment-form recruitment-form-compact" onSubmit={save}>
      <fieldset className="recruitment-compact-information">
        <legend>모임 정보</legend>
        <label className="recruitment-compact-field">
          <span className="recruitment-compact-label">
            <span>모임 제목 <span aria-hidden="true" className="recruitment-required">*</span></span>
            <small aria-hidden="true">{title.length}/200</small>
          </span>
          <input required maxLength={200} value={title} disabled={submit.isPending}
            onChange={e => { setTitle(e.target.value); updateId() }} placeholder="예: 토요일 저녁 게임 모임"/>
        </label>
        <label className="recruitment-compact-field">
          <span className="recruitment-compact-label">
            <span>모임 안내 <span className="recruitment-optional">(선택)</span></span>
            <small aria-hidden="true">{description.length}/2,000</small>
          </span>
          <textarea rows={embedded ? 2 : 3} maxLength={2000} value={description} disabled={submit.isPending}
            onChange={e => { setDescription(e.target.value); updateId() }} placeholder="모임 목적이나 준비물을 적어 주세요."/>
        </label>
      </fieldset>
      <fieldset>
        <legend>일정 및 정원</legend>
        <div className="recruitment-compact-core">
          <DateTimeFields value={startsAt} disabled={submit.isPending}
            fixedDate={embedded && initialDate && initialHour===undefined && !editing ? initialDate : undefined}
            minValue={seoulDateTime(Math.ceil((deadlineMinimum(Date.now()) + twoHours) / fiveMinutes) * fiveMinutes)} summaryLabel="모임 시작"
            onChange={next => {
              setStartsAt(next)
              const cutoff = seoulDateTime(Date.parse(next + ':00+09:00') - twoHours)
              if (!editing && !customDeadline) setDeadline(proposedDeadline(next))
              else if (!deadline || deadline > cutoff || Date.parse(deadline + ':00+09:00') < deadlineMinimum(Date.now()))
                setDeadline(proposedDeadline(next))
              updateId()
            }} />
          <label className="recruitment-compact-field recruitment-capacity-field">모집 정원
            <span className="recruitment-capacity-input">
              <input required type="number" min={1} max={100} value={capacity}
                disabled={submit.isPending} onChange={e => { capacityTouched.current=true;setCapacity(Number(e.target.value)); updateId() }}/>
              <span aria-hidden="true">명</span>
            </span>
          </label>
        </div>
      </fieldset>
      <fieldset>
        <VotingDeadline value={deadline} disabled={submit.isPending} custom={customDeadline}
          onCustomChange={enabled => {
            setCustomDeadline(enabled)
            if (!enabled) setDeadline(editing && editBaseline && startsAt === toLocalDateTime(editBaseline.startsAt)
              ? toLocalDateTime(editBaseline.responseDeadline) : proposedDeadline(startsAt))
            updateId()
          }}
          latest={Number.isFinite(latestDeadline) ? latestDeadline : undefined}
          onChange={next => { setDeadline(next); setCustomDeadline(true); updateId() }}/>
        <p className="muted recruitment-compact-deadline-help">최소 2시간 · 기본 3일 · 최대 7일 · 모임 시작 2시간 전까지</p>
      </fieldset>
      {!editing && <p className="recruitment-compact-notice">모집자는 자동 참여하지 않습니다. 생성 후 참여 여부를 선택하세요.</p>}
      {error && <p role="alert" className="feedback error">{error}</p>}
      {editing && detail.error && editBaseline && <Feedback error={detail.error} retry={() => void detail.refetch()}/>}
      {submit.error && <Feedback error={submit.error}/>}
      <div className="recruitment-form-actions">
        {embedded ? <button type="button" className="button" onClick={onClose} disabled={submit.isPending}>취소</button> :
          <Link className="button" to={returnPath} {...returnOptions}>취소</Link>}
        <button className="button primary" type="submit" disabled={submit.isPending}>
          {submit.isPending ? '저장 중…' : editing ? '수정 저장' : '모임 모집 시작'}
        </button>
      </div>
    </form>
  </section>
}
