import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { canPopPwaDetail, isAndroidStandalonePwa, pwaDetailOrigin, pwaReturnPath } from '../features/pwa/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Plus, Settings2, Pin, MessageSquare, BarChart3, CalendarDays } from 'lucide-react'
import { boardApi } from '../api/board'
import { api, AUTH_INVALID, isTemporaryError } from '../api/client'
import { useGroupSession } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import { postDate, refreshPosts } from '../features/board/queries'
import { FormattedContent, validateFormatting } from '../features/board/formatting'
import { FormatEditor } from '../features/board/FormatEditor'
import { DateTimeFields, todayInSeoul } from '../components/DateTimeFields'
import { Comments } from '../features/board/Comments'
import { TargetReportDialog } from '../features/support/TargetReportDialog'
import { PollPanel } from '../features/board/PollPanel'
import { recruitmentApi, type Recruitment } from '../features/recruitment/api'
import type { PollCreation, SelectionMode, Visibility } from '../features/board/pollApi'
import { useUnsaved } from '../hooks/useUnsaved'
import type { ContentFormat, PostDetails } from '../features/board/types'
import { postRecoveryKey, restorePostDraft, keepPostDraftForRecovery, clearPostRecoveryDraft } from '../features/board/postDraftRecovery'

function deadlineInDays(days: number): string {
  return new Date(Date.now() + days * 86_400_000)
    .toLocaleString('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .replace(' ', 'T').slice(0,16)
}

export function PostList() {
  const { session, me, key } = useGroupSession()
  const location=useLocation()
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('page') || 0), rawCategory = Number(params.get('categoryId') || 0)
  const page = Number.isSafeInteger(rawPage) && rawPage >= 0 && rawPage <= 10000000 ? rawPage : 0
  const categoryId = Number.isSafeInteger(rawCategory) && rawCategory > 0 ? rawCategory : undefined
  const categories = useQuery({ queryKey: [...key, 'board', 'categories'], queryFn: () => boardApi.categories(session!) })
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const posts = useQuery({ queryKey: [...key, 'board', 'posts', { page, size: 20, categoryId }], queryFn: () => boardApi.posts(session!, page, 20, categoryId) })
  // The board references the canonical recruitment records; it does not duplicate
  // meetings as ordinary posts (so edits, closure and deletion stay in sync).
  const showMeetings=page===0 && !categoryId
  const openMeetings=useQuery({queryKey:[...key,'recruitments','OPEN',0],
    queryFn:()=>recruitmentApi.list(session!,'OPEN',0),enabled:showMeetings})
  const closedMeetings=useQuery({queryKey:[...key,'recruitments','CLOSED',0],
    queryFn:()=>recruitmentApi.list(session!,'CLOSED',0),enabled:showMeetings})
  const activeMeetings=showMeetings?(openMeetings.data?.content??[]):[]
  const endedMeetings=showMeetings?(closedMeetings.data?.content??[]):[]
  const meetingCount=activeMeetings.length+endedMeetings.length
  const base = `/groups/${session!.groupId}`
  const tabQueryOptions = () => ({ replace: isAndroidStandalonePwa(), state: location.state })
  function changePage(next: number) { const p = new URLSearchParams(params); p.set('page', String(next)); setParams(p, tabQueryOptions()) }
  function meetingRow(item: Recruitment) {
    const closed=item.status==='CLOSED'
    return <li key={'meeting-'+item.recruitmentId}
      className={'board-recruitment-row '+(closed?'closed-poll-post':'active-poll-post')}>
      <Link to={base+'/recruitments/'+item.recruitmentId}
        state={{fromBoard:true,postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}>
        <span className="post-list-title">
          <span className="poll-list-badge"><CalendarDays size={16}/>
            {closed?'마감된 모임 투표':item.status==='FULL'?'정원 충족 모임 투표':'모집 중 모임 투표'}
          </span>
          <strong>{item.title}</strong>
          <span className="board-recruitment-meta">
            모임 {new Date(item.startsAt).toLocaleString('ko-KR',{timeZone:'Asia/Seoul',
              month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})}
            {' · '}{item.participatingCount}/{item.capacity}명 참여
          </span>
        </span>
        <span className="post-author">{item.authorNickname}</span>
        <time>{postDate(item.createdAt)}</time>
      </Link>
    </li>
  }
  return <section className="page board-page"><div className="section-head"><div><h1><MessageSquare size={29} /> 파티 게시판</h1><p className="muted">{group.data?.name || session!.name} · 파티원들과 소식과 이야기를 나누세요.</p></div><div className="actions wrap">{me.data!.role === 'OWNER' && <Link className="button" to={`${base}/categories`} state={{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><Settings2 size={16} /> 카테고리 관리</Link>}<Link className="button" to={`${base}/posts/new`} state={{postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><Plus size={16} /> 일반 글쓰기</Link><Link className="button primary" to={`${base}/posts/polls/new`} state={{postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><BarChart3 size={16} /> 투표 만들기</Link></div></div>
    <div className="category-tabs" aria-label="카테고리 필터"><button type="button" className={!categoryId ? 'active' : ''} onClick={() => setParams({}, tabQueryOptions())}>모든 글</button>{categories.data?.map(c => <button type="button" key={c.categoryId} className={categoryId === c.categoryId ? 'active' : ''} onClick={() => setParams({ categoryId: String(c.categoryId) }, tabQueryOptions())}>{c.name}</button>)}</div><div className="card board-list">
      {categories.error && <Feedback error={categories.error} retry={() => void categories.refetch()} />}
      {categories.data?.length === 0 && <p className="feedback">기본 카테고리를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.</p>}
      {showMeetings&&<div className="board-meeting-overview">
        <span>모임 투표는 게시글과 함께 표시됩니다. 모든 모임은 기존 모임 목록에서 확인할 수 있습니다.</span>
        <Link to={base+'?view=recruitment'}>전체 모임 보기</Link>
      </div>}
      {showMeetings&&openMeetings.error&&<Feedback error={openMeetings.error} retry={()=>void openMeetings.refetch()}/>}
      {showMeetings&&closedMeetings.error&&<Feedback error={closedMeetings.error} retry={()=>void closedMeetings.refetch()}/>}
      {posts.isPending ? <Loading /> : posts.error ? <Feedback error={posts.error} retry={() => void posts.refetch()} /> : <><div className="post-list-head"><span>제목</span><span>작성자</span><span>작성일</span></div>{(posts.data.content.length>0||meetingCount>0) ? <ul className="post-list">
      {activeMeetings.map(meetingRow)}
      {posts.data.content.map(post => <li key={post.postId} className={post.poll ? post.pollClosed ? 'closed-poll-post' : 'active-poll-post' : post.pinned ? 'pinned-post' : ''}><Link to={`${base}/posts/${post.postId}`} state={{...(location.state && typeof location.state === 'object' ? location.state : {}),postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><span className="post-list-title">{post.poll ? <span className="poll-list-badge"><BarChart3 size={16}/>{post.pollClosed ? '마감 투표' : '진행 중 투표'}</span> : <>{post.pinned && <span className="pin-badge"><Pin size={16} /> 고정 공지</span>}<span className="badge">{post.categoryName}</span></>}<strong>{post.title}</strong></span><span className="post-author">{post.authorNickname}</span><time>{postDate(post.createdAt)}</time></Link></li>)}
      {endedMeetings.map(meetingRow)}
      </ul> : <p className="board-empty">{showMeetings&&(openMeetings.isPending||closedMeetings.isPending)?'모임 투표를 불러오는 중입니다.':'게시글과 모임 투표가 없습니다.'}</p>}<div className="pagination"><button className="button small" disabled={page === 0} onClick={() => changePage(page - 1)}>이전 페이지</button><span>{page + 1} / {Math.max(posts.data.totalPages, 1)} · 게시글 {posts.data.totalElements}개</span><button className="button small" disabled={!posts.data.hasNext} onClick={() => changePage(page + 1)}>다음 페이지</button></div></>}
    </div></section>
}

export function PostDetail() {
  const [notificationParams] = useSearchParams()
  const location = useLocation()
  const originalListSearch = (location.state as {postListSearch?:unknown}|null)?.postListSearch
  const listSearch = typeof originalListSearch === 'string' && originalListSearch.startsWith('?')
    && originalListSearch.length < 1000 ? originalListSearch : ''
  const { session, me, key } = useGroupSession()
  const id = Number(useParams().postId)
  const [reportOpen,setReportOpen] = useState(false)
  const navigate = useNavigate(), client = useQueryClient()
  const post = useQuery({ queryKey: [...key, 'board', 'post', id], queryFn: () => boardApi.post(session!, id), enabled: Number.isSafeInteger(id) && id > 0 })
  const remove = useMutation({ mutationFn: () => boardApi.delete(session!, id), onSuccess: async () => { client.removeQueries({ queryKey: [...key, 'board', 'post', id] }); await refreshPosts(client, key); navigate(`/groups/${session!.groupId}/posts`, { replace: true }) } })
  const pin = useMutation({ mutationFn: (pinned: boolean) => boardApi.pin(session!, id, pinned), onSuccess: async data => { client.setQueryData([...key, 'board', 'post', id], data); await refreshPosts(client, key) } })
  if (!Number.isSafeInteger(id) || id < 1) return <div className="page"><p role="alert">잘못된 게시글 주소입니다.</p></div>
  if (post.isPending) return <Loading />
  if (post.error) return <div className="page"><Feedback error={post.error} retry={() => void post.refetch()} /></div>
  const data = post.data, own = data.authorId === me.data!.memberId, canDelete = own || me.data!.role === 'OWNER'
  return <article className="page board-page"><Link className="back-link" to={`/groups/${session!.groupId}/posts${listSearch}`} state={location.state}
      replace={isAndroidStandalonePwa() && !canPopPwaDetail(location, `/groups/${session!.groupId}/posts${listSearch}`)}
      onClick={event=>{
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        if (canPopPwaDetail(location, `/groups/${session!.groupId}/posts${listSearch}`)) {
          event.preventDefault(); navigate(-1)
        }
      }}><ArrowLeft size={16} /> 게시글 목록</Link><div className="card post-detail"><div className="post-detail-top"><span className="badge">{data.categoryName}</span><div className="actions wrap">{data.pinned && <span className="pin-badge"><Pin size={16} />고정 공지</span>}{me.data!.role === 'OWNER' && <button className="button pin-button" disabled={pin.isPending} onClick={() => pin.mutate(!data.pinned)}><Pin size={17} />{data.pinned ? '공지 고정 해제' : '공지 고정'}</button>}</div></div><h1>{data.title}</h1><div className="post-meta"><span>{data.authorNickname}</span><span>작성 {postDate(data.createdAt)}</span>{data.updatedAt !== data.createdAt && <span>수정 {postDate(data.updatedAt)}</span>}</div><FormattedContent content={data.content || ''} format={data.contentFormat} /><PollPanel postId={id}/><div className="post-actions"><button type="button" className="button" onClick={()=>setReportOpen(true)}>게시글 신고</button>{own && <Link className="button" to={`/groups/${session!.groupId}/posts/${id}/edit`}
        state={{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}>게시글 수정</Link>}{canDelete && <button className="button danger" disabled={remove.isPending} onClick={() => { if (window.confirm('이 게시글을 삭제할까요? 삭제한 내용은 복구할 수 없습니다.')) remove.mutate() }}>{remove.isPending ? '삭제 중…' : '게시글 삭제'}</button>}</div>{remove.error && <Feedback error={remove.error} />}{pin.error && <Feedback error={pin.error} />}</div>{notificationParams.has('comment') && <p role="status" className="muted small-text">댓글 알림에서 이동했어요. 댓글이 보이지 않으면 더 보기를 확인하세요. 삭제된 댓글은 표시되지 않습니다.</p>}<Comments postId={id} />{reportOpen&&<TargetReportDialog targetType="POST" targetId={id} targetLabel={`게시글: ${data.title}`} onClose={()=>setReportOpen(false)}/>}</article>
}

export function PostEditor({ editing = false, poll = false }: { editing?: boolean; poll?: boolean }) {
  const { session, me, key } = useGroupSession()
  const id = Number(useParams().postId)
  const categories = useQuery({ queryKey: [...key, 'board', 'categories'], queryFn: () => boardApi.categories(session!) })
  const post = useQuery({ queryKey: [...key, 'board', 'post', id], queryFn: () => boardApi.post(session!, id), enabled: editing && Number.isSafeInteger(id) && id > 0, refetchOnWindowFocus: false })
  if (editing && (!Number.isSafeInteger(id) || id < 1)) return <div className="page"><p role="alert">잘못된 게시글 주소입니다.</p></div>
  if (categories.isPending || (editing && post.isPending)) return <Loading />
  if (!categories.data || (categories.error && !isTemporaryError(categories.error)) || (editing && (!post.data || (post.error && !isTemporaryError(post.error))))) return <div className="page"><Feedback error={categories.error || post.error} retry={() => { void categories.refetch(); if (editing) void post.refetch() }} /></div>
  if (editing && post.data!.authorId !== me.data!.memberId) return <div className="page"><p role="alert">작성자만 게시글을 수정할 수 있습니다.</p></div>
  return <>{(categories.error || (editing && post.error)) && <Feedback error={categories.error || post.error} retry={() => { void categories.refetch(); if (editing) void post.refetch() }} />}<PostForm key={`${session!.revision}-${editing ? id : poll ? 'new-poll' : 'new-post'}`} initial={editing ? post.data : undefined} categories={categories.data} pollForm={poll} /></>
}
function PostForm({ initial, categories, pollForm = false }: { initial?: PostDetails; categories: { categoryId: number; name: string }[]; pollForm?: boolean }) {
  const { session, me, key } = useGroupSession()
  const navigate = useNavigate(), client = useQueryClient(), location = useLocation()
  const pollEnabled = pollForm && !initial
  const draftKey = postRecoveryKey(session!.groupId, session!.accountUserId,
    initial ? 'edit:' + initial.postId : pollEnabled ? 'new-poll' : 'new-post')
  const [restored] = useState(() => restorePostDraft(draftKey))
  const [defaultDeadline] = useState(() => deadlineInDays(7))
  const defaultCategory = String(initial?.categoryId ?? categories.find(c=>c.name==='공통')?.categoryId ?? categories[0]?.categoryId ?? '')
  const defaultFormat: ContentFormat = initial?.contentFormat || (initial ? 'PLAIN' : 'MARKDOWN_V1')
  const [category, setCategory] = useState(restored?.category ?? defaultCategory)
  const [title, setTitle] = useState(restored?.title ?? initial?.title ?? '')
  const [content, setContent] = useState(restored?.content ?? initial?.content ?? '')
  const [contentFormat, setContentFormat] = useState<ContentFormat>(restored?.contentFormat ?? defaultFormat)
  const [pollVisibility, setPollVisibility] = useState<Visibility>(restored?.pollVisibility ?? 'PUBLIC')
  const [pollMode, setPollMode] = useState<SelectionMode>(restored?.pollMode ?? 'SINGLE')
  const [pollDeadline, setPollDeadline] = useState(restored?.pollDeadline ?? defaultDeadline)
  const [pollPeriod, setPollPeriod] = useState<number | 'custom'>(restored?.pollPeriod ?? 7)
  const [pollOptions, setPollOptions] = useState(restored?.pollOptions ?? ['', ''])
  const [validation, setValidation] = useState(''), [saved, setSaved] = useState(false)
  const [destination, setDestination] = useState<number | null>(null)
  const saveNavigationStarted = useRef(false)
  const [original] = useState(() => JSON.stringify({
    category: defaultCategory, title: initial?.title ?? '', content: initial?.content ?? '',
    contentFormat: defaultFormat, pollEnabled, pollVisibility: 'PUBLIC', pollMode: 'SINGLE',
    pollDeadline: defaultDeadline, pollPeriod: 7, pollOptions: ['', ''],
  }))
  const snapshot = { category, title, content, contentFormat, pollEnabled,
    pollVisibility, pollMode, pollDeadline, pollPeriod, pollOptions }
  const dirty = !saved && original !== JSON.stringify(snapshot)
  useUnsaved(dirty)
  useEffect(() => {
    if (restored) clearPostRecoveryDraft(draftKey)
  }, [restored, draftKey])
  useEffect(() => {
    if (!draftKey) return
    const preserveOnTokenExpiry = (event: Event) => {
      const value = (event as CustomEvent<{ groupId: number; token: string }>).detail
      if (!dirty || !value || value.groupId !== session!.groupId || value.token !== session!.token) return
      keepPostDraftForRecovery(draftKey, {
        category, title, content, contentFormat, pollVisibility, pollMode,
        pollDeadline, pollPeriod, pollOptions,
      })
    }
    window.addEventListener(AUTH_INVALID, preserveOnTokenExpiry)
    return () => window.removeEventListener(AUTH_INVALID, preserveOnTokenExpiry)
  }, [draftKey, dirty, session, category, title, content, contentFormat,
    pollVisibility, pollMode, pollDeadline, pollPeriod, pollOptions])
  const save = useMutation({ mutationFn: async () => {
    const poll: PollCreation | undefined = !initial && pollEnabled ? {
      visibility: pollVisibility,
      selectionMode: pollMode,
      closesAt: new Date(pollDeadline + ':00+09:00').toISOString(),
      options: pollOptions.map(value => value.trim()),
    } : undefined
    const body = { categoryId: Number(category), title: title.trim(), content, contentFormat, ...(poll ? { poll } : {}) }
    const result = initial ? await boardApi.update(session!, initial.postId, body) : await boardApi.create(session!, body)
    setSaved(true)
    clearPostRecoveryDraft(draftKey)
    // 저장 완료 상태가 렌더된 다음 이동해 미저장 경고가 다시 나오지 않도록 합니다.
    await refreshPosts(client, key)
    return result.postId
  }, onSuccess: id => setDestination(id) })
  const base = `/groups/${session!.groupId}`
  const returnPath = pwaReturnPath(location, initial ? base + '/posts/' + initial.postId : base + '/posts')
  const popParent = canPopPwaDetail(location, returnPath)
  useEffect(() => {
    if (!saved || destination === null || saveNavigationStarted.current) return
    saveNavigationStarted.current = true
    // Saving an edit must return to the existing detail, not replace the
    // edit entry with a second identical detail. New posts keep their list origin.
    if (initial && popParent) navigate(-1)
    else navigate(base + '/posts/' + destination, { replace: true, state: initial ? undefined : location.state })
  }, [saved, destination, navigate, base, initial, popParent, location.state])
  const returnOptions = { replace: isAndroidStandalonePwa() && !popParent,
    onClick: (event: React.MouseEvent<HTMLAnchorElement>) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      if (popParent) { event.preventDefault(); navigate(-1) }
    } }

  return <section className="page board-page board-composer-page">
    <Link className="back-link" to={returnPath} {...returnOptions}><ArrowLeft size={16} /> {initial ? '게시글로 돌아가기' : '목록으로'}</Link>
    {restored && <p className="feedback" role="status">인증을 복구한 뒤 작성 중이던 초안을 되살렸습니다. 저장 전 내용을 확인해 주세요.</p>}
    <div className="board-composer-intro">
      <h1>{initial ? '게시글 수정' : pollEnabled ? '새 게시판 투표' : '게시글 작성'}</h1>
      <p className="muted">{pollEnabled ? '투표 내용과 참여 방식을 설정해 파티원들에게 투표를 요청하세요.' : '작성자: ' + me.data!.nickname}</p>
    </div>
    {categories.length === 0 ?
      <div className="card board-empty">
        <p>{me.data!.role === 'OWNER' ? '카테고리를 먼저 만들어 주세요.' : '그룹 관리자가 카테고리를 생성해야 글을 작성할 수 있어요.'}</p>
        {me.data!.role === 'OWNER' && <Link className="button primary" to={base + '/categories'}>카테고리 관리</Link>}
      </div> :
      <form className={'card post-form post-editor-form board-composer' + (pollEnabled ? ' post-poll-create-form' : '')} onSubmit={e => {
        e.preventDefault()
        if (!category || !title.trim() || !content.trim() || title.trim().length > 200 || content.trim().length > 20000) {
          setValidation('카테고리와 제목·본문을 확인해 주세요. 제목은 200자, 본문은 20,000자까지 입력할 수 있어요.')
          return
        }
        if (!validateFormatting(content, contentFormat)) {
          setValidation('링크는 http 또는 https 주소만 사용할 수 있어요.')
          return
        }
        if (pollEnabled && !initial) {
          const trimmed = pollOptions.map(value => value.trim())
          const closes = new Date(pollDeadline + ':00+09:00')
          if (trimmed.length < 2 || trimmed.length > 10 || trimmed.some(value => !value || value.length > 100) ||
            new Set(trimmed.map(value => value.toLowerCase())).size !== trimmed.length ||
            !pollDeadline || Number.isNaN(closes.getTime()) || closes.getTime() <= Date.now()) {
            setValidation('선택지는 2~10개로 중복 없이 입력하고, 투표 마감 시각은 미래로 설정해 주세요.')
            return
          }
        }
        if (!save.isPending && !saved) { setValidation(''); save.mutate() }
      }}>
        {!pollEnabled && <div className="board-composer-field">
          <label htmlFor="board-category" className="board-composer-required">카테고리</label>
          <select id="board-category" required value={category} onChange={e => setCategory(e.target.value)} disabled={save.isPending}>
            <option value="">카테고리를 선택하세요</option>
            {categories.map(c => <option key={c.categoryId} value={c.categoryId}>{c.name}</option>)}
          </select>
        </div>}
        <div className="board-composer-field">
          <label htmlFor="board-title" className="board-composer-required">제목</label>
          <input id="board-title" required maxLength={200} value={title} onChange={e => setTitle(e.target.value)}
            disabled={save.isPending} placeholder={pollEnabled ? '투표 제목을 입력해 주세요.' : '게시글 제목을 입력해 주세요.'} />
        </div>
        <div className="board-composer-field post-body-field">
          <label htmlFor="post-content" className="board-composer-required">본문</label>
          <FormatEditor content={content} format={contentFormat} disabled={save.isPending}
            onChange={draft => { setContent(draft.content); setContentFormat(draft.format) }} />
        </div>
        {pollEnabled && <>
          <div className="board-poll-options-editor">
            <div className="board-composer-section-title">
              <h2>선택지</h2>
              <span className="muted small-text">2~10개 · 각 100자 이내</span>
            </div>
            <p className="board-composer-option-count" aria-live="polite">현재 {pollOptions.length}/10개</p>
            {pollOptions.map((value, i) => <div className="board-poll-option-row" key={i}>
              <span className="board-composer-option-number" aria-hidden="true">{i + 1}</span>
              <input aria-label={'선택지 ' + (i + 1)} required maxLength={100}
                placeholder={'선택지 ' + (i + 1)} disabled={save.isPending} value={value}
                onChange={e => setPollOptions(values => values.map((v, j) => j === i ? e.target.value : v))} />
              <button type="button" className="button small board-composer-remove" aria-label={'선택지 ' + (i + 1) + ' 삭제'}
                disabled={pollOptions.length <= 2 || save.isPending}
                onClick={() => setPollOptions(values => values.filter((_, j) => j !== i))}>삭제</button>
            </div>)}
            <button type="button" className="button board-composer-add" disabled={pollOptions.length >= 10 || save.isPending}
              onClick={() => setPollOptions(values => [...values, ''])}><Plus size={17} /> 선택지 추가</button>
          </div>
          <div className="board-composer-settings">
            <div className="board-composer-section-title"><h2>투표 설정</h2></div>
            <div className="board-poll-editor-controls">
              <fieldset className="board-composer-radio-group">
                <legend>공개 방식</legend>
                <div className="board-composer-choice-grid">
                  <label className={'board-composer-choice' + (pollVisibility === 'PUBLIC' ? ' selected' : '')}>
                    <input type="radio" name="board-poll-visibility" value="PUBLIC" checked={pollVisibility === 'PUBLIC'}
                      onChange={() => setPollVisibility('PUBLIC')} disabled={save.isPending} />
                    <span><strong>공개 투표</strong><small>응답자 정보를 확인할 수 있어요.</small></span>
                  </label>
                  <label className={'board-composer-choice' + (pollVisibility === 'ANONYMOUS' ? ' selected' : '')}>
                    <input type="radio" name="board-poll-visibility" value="ANONYMOUS" checked={pollVisibility === 'ANONYMOUS'}
                      onChange={() => setPollVisibility('ANONYMOUS')} disabled={save.isPending} />
                    <span><strong>익명 투표</strong><small>마감 후에도 응답자 이름은 숨겨요.</small></span>
                  </label>
                </div>
              </fieldset>
              <fieldset className="board-composer-radio-group">
                <legend>선택 방식</legend>
                <div className="board-composer-choice-grid">
                  <label className={'board-composer-choice' + (pollMode === 'SINGLE' ? ' selected' : '')}>
                    <input type="radio" name="board-poll-mode" value="SINGLE" checked={pollMode === 'SINGLE'}
                      onChange={() => setPollMode('SINGLE')} disabled={save.isPending} />
                    <span><strong>단일 선택</strong><small>하나의 항목만 선택해요.</small></span>
                  </label>
                  <label className={'board-composer-choice' + (pollMode === 'MULTIPLE' ? ' selected' : '')}>
                    <input type="radio" name="board-poll-mode" value="MULTIPLE" checked={pollMode === 'MULTIPLE'}
                      onChange={() => setPollMode('MULTIPLE')} disabled={save.isPending} />
                    <span><strong>복수 선택</strong><small>여러 항목을 선택할 수 있어요.</small></span>
                  </label>
                </div>
              </fieldset>
            </div>
            <fieldset className="board-poll-deadline board-composer-radio-group">
              <legend>투표 마감 (한국시간)</legend>
              <div className="board-poll-presets" role="group" aria-label="마감 기간 빠른 선택">
                {([1, 3, 7, 14, 30] as const).map(days => <button type="button" key={days}
                  className={'button small' + (pollPeriod === days ? ' active' : '')}
                  aria-pressed={pollPeriod === days} disabled={save.isPending}
                  onClick={() => { setPollPeriod(days); setPollDeadline(deadlineInDays(days)) }}>{days}일 후</button>)}
                <button type="button" className={'button small' + (pollPeriod === 'custom' ? ' active' : '')}
                  aria-pressed={pollPeriod === 'custom'} disabled={save.isPending}
                  onClick={() => setPollPeriod('custom')}>직접 설정</button>
              </div>
              {pollPeriod === 'custom' ? <DateTimeFields value={pollDeadline}
                onChange={setPollDeadline} disabled={save.isPending} minDate={todayInSeoul()}
                quickTimes={['18:00', '20:00', '23:00', '23:59']} summaryLabel="투표 마감" /> :
                <p className="board-poll-deadline-preview" aria-live="polite">
                  마감 예정: {pollDeadline.replace('T', ' ')} (한국시간)
                </p>}
            </fieldset>
          </div>
          <p className="board-composer-notice">익명 투표는 진행 중에도 선택지별 득표수가 표시되지만, 마감 후에도 응답자 이름은 공개하지 않습니다.
            투표 생성 후에는 선택지와 투표 유형을 변경할 수 없습니다.</p>
        </>}
        {validation && <p role="alert" className="feedback error">{validation}</p>}
        {save.error && <Feedback error={save.error} />}
        <div className="post-form-actions">
          <Link className="button" to={returnPath} {...returnOptions}>취소</Link>
          <button className="button primary" disabled={save.isPending || saved}>
            {save.isPending ? '저장 중…' : pollEnabled ? '투표 등록' : '게시글 저장'}
          </button>
        </div>
      </form>}
  </section>
}
