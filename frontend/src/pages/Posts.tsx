import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { canPopPwaDetail, isAndroidStandalonePwa, pwaDetailOrigin, pwaReturnPath } from '../features/pwa/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Plus, Settings2, Pin, MessageSquare, BarChart3 } from 'lucide-react'
import { boardApi } from '../api/board'
import { ApiError, AUTH_INVALID, isTemporaryError } from '../api/client'
import { useGroupSession } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import { postDate, refreshPosts } from '../features/board/queries'
import { FormattedContent, validateFormatting } from '../features/board/formatting'
import { FormatEditor } from '../features/board/FormatEditor'
import { CalendarDaysPicker, deadlineMaximum, deadlineMinimum, fiveMinutes, seoulDateTime, todayInSeoul } from '../components/DateTimeFields'
import { categoryLabel, dateOptionLabel } from '../features/board/boardLabels'
import { VotingDeadline } from '../components/VotingDeadline'
import { Comments } from '../features/board/Comments'
import { TargetReportDialog } from '../features/support/TargetReportDialog'
import { PollPanel } from '../features/board/PollPanel'
import type { PollCreation, SelectionMode, Visibility } from '../features/board/pollApi'
import { useUnsaved } from '../hooks/useUnsaved'
import type { ContentFormat, PostDetails } from '../features/board/types'
import { postRecoveryKey, restorePostDraft, keepPostDraftForRecovery, clearPostRecoveryDraft } from '../features/board/postDraftRecovery'


export function PostList() {
  const { session, me, key } = useGroupSession()
  const location=useLocation()
  const [params, setParams] = useSearchParams()
  const rawPage = Number(params.get('page') || 0), rawCategory = Number(params.get('categoryId') || 0)
  const page = Number.isSafeInteger(rawPage) && rawPage >= 0 && rawPage <= 10000000 ? rawPage : 0
  const categoryId = Number.isSafeInteger(rawCategory) && rawCategory > 0 ? rawCategory : undefined
  const categories = useQuery({ queryKey: [...key, 'board', 'categories'], queryFn: () => boardApi.categories(session!) })
  const posts = useQuery({ queryKey: [...key, 'board', 'posts', { page, size: 20, categoryId }], queryFn: () => boardApi.posts(session!, page, 20, categoryId) })
  const base = `/groups/${session!.groupId}`
  const tabQueryOptions = () => ({ replace: isAndroidStandalonePwa(), state: location.state })
  function changePage(next: number) { const p = new URLSearchParams(params); p.set('page', String(next)); setParams(p, tabQueryOptions()) }
  return <section className="page board-page"><div className="section-head"><div><h1><MessageSquare size={29} /> 파티 게시판</h1><p className="muted">글과 투표를 확인하세요.</p></div><div className="actions wrap">{me.data!.role === 'OWNER' && <Link className="button" to={`${base}/categories`} state={{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><Settings2 size={16} /> 카테고리 관리</Link>}<Link className="button" to={`${base}/posts/new`} state={{postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><Plus size={16} /> 일반 글쓰기</Link><Link className="button primary" to={`${base}/posts/polls/new`} state={{postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><BarChart3 size={16} /> 투표 만들기</Link></div></div>
    <div className="category-tabs" aria-label="카테고리 필터"><button type="button" className={!categoryId ? 'active' : ''} onClick={() => setParams({}, tabQueryOptions())}>모든 글</button>{categories.data?.map(c => <button type="button" key={c.categoryId} className={categoryId === c.categoryId ? 'active' : ''} onClick={() => setParams({ categoryId: String(c.categoryId) }, tabQueryOptions())}>{categoryLabel(c.name)}</button>)}</div><div className="card board-list">
      {categories.error && <Feedback error={categories.error} retry={() => void categories.refetch()} />}
      {categories.data?.length === 0 && <p className="feedback">기본 카테고리를 불러오지 못했습니다. 새로고침 후 다시 시도해 주세요.</p>}
      {posts.isPending ? <Loading /> : posts.error ? <Feedback error={posts.error} retry={() => void posts.refetch()} /> : <><div className="post-list-head"><span>제목</span><span>작성자</span><span>작성일</span></div>{posts.data.content.length>0 ? <ul className="post-list">
      {posts.data.content.map(post => <li key={post.postId} className={post.poll ? post.pollClosed ? 'closed-poll-post' : 'active-poll-post' : post.pinned ? 'pinned-post' : ''}><Link to={`${base}/posts/${post.postId}`} state={{...(location.state && typeof location.state === 'object' ? location.state : {}),postListSearch:location.search,partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><span className="post-list-title">{post.poll ? <span className="poll-list-badge"><BarChart3 size={16}/>{post.pollClosed ? '마감 투표' : '진행 중 투표'}</span> : <>{post.pinned && <span className="pin-badge"><Pin size={16} /> 고정 공지</span>}<span className="badge">{categoryLabel(post.categoryName)}</span></>}<strong>{post.title}</strong></span><span className="post-author">{post.authorNickname}</span><time>{postDate(post.createdAt)}</time></Link></li>)}
      </ul> : <p className="board-empty">게시글이 없습니다.</p>}<div className="pagination"><button className="button small" disabled={page === 0} onClick={() => changePage(page - 1)}>이전 페이지</button><span>{page + 1} / {Math.max(posts.data.totalPages, 1)} · 게시글 {posts.data.totalElements}개</span><button className="button small" disabled={!posts.data.hasNext} onClick={() => changePage(page + 1)}>다음 페이지</button></div></>}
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
  const remove = useMutation({ mutationFn: () => boardApi.delete(session!, id), onSuccess: async () => { client.removeQueries({ queryKey: [...key, 'board', 'post', id] }); await refreshPosts(client, key); navigate(`/groups/${session!.groupId}/posts${listSearch}`, { replace: true }) } })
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
      }}><ArrowLeft size={16} /> 게시글 목록</Link><div className="card post-detail"><div className="post-detail-top"><span className="badge">{categoryLabel(data.categoryName)}</span><div className="actions wrap">{data.pinned && <span className="pin-badge"><Pin size={16} />고정 공지</span>}{me.data!.role === 'OWNER' && <button className="button pin-button" disabled={pin.isPending} onClick={() => pin.mutate(!data.pinned)}><Pin size={17} />{data.pinned ? '공지 고정 해제' : '공지 고정'}</button>}</div></div><h1>{data.title}</h1><div className="post-meta"><span>{data.authorNickname}</span><span>작성 {postDate(data.createdAt)}</span>{data.updatedAt !== data.createdAt && <span>수정 {postDate(data.updatedAt)}</span>}</div><FormattedContent content={data.content || ''} format={data.contentFormat} /><PollPanel postId={id}/><div className="post-actions"><button type="button" className="button" onClick={()=>setReportOpen(true)}>게시글 신고</button>{own && <Link className="button" to={`/groups/${session!.groupId}/posts/${id}/edit`}
        state={{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}>게시글 수정</Link>}{canDelete && <button className="button danger" disabled={remove.isPending} onClick={() => { if (window.confirm('이 게시글을 삭제할까요? 삭제한 내용은 복구할 수 없습니다.')) remove.mutate() }}>{remove.isPending ? '삭제 중…' : '게시글 삭제'}</button>}</div>{remove.error && <Feedback error={remove.error} />}{pin.error && <Feedback error={pin.error} />}</div><Comments targetCommentId={Number(notificationParams.get('comment')) || undefined} key={session!.groupId + ":" + session!.revision + ":" + id} postId={id} />{reportOpen&&<TargetReportDialog targetType="POST" targetId={id} targetLabel={`게시글: ${data.title}`} onClose={()=>setReportOpen(false)}/>}</article>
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
  const [editRevision, setEditRevision] = useState(restored?.editRevision ?? initial?.editRevision)
  const [needsReview, setNeedsReview] = useState(false)
  const latest = useQuery({
    queryKey: [...key, 'board', 'post', initial?.postId, 'edit-conflict'],
    queryFn: () => boardApi.post(session!, initial!.postId),
    enabled: false,
  })
  const [defaultDeadline] = useState(() => seoulDateTime(Math.floor((Date.now() + 3 * 86_400_000) / fiveMinutes) * fiveMinutes))
  const defaultCategory = String(initial?.categoryId ?? categories.find(c=>c.name==='공통')?.categoryId ?? categories[0]?.categoryId ?? '')
  const defaultFormat: ContentFormat = initial?.contentFormat || (initial ? 'PLAIN' : 'MARKDOWN_V1')
  const [category, setCategory] = useState(restored?.category ?? defaultCategory)
  const [title, setTitle] = useState(restored?.title ?? initial?.title ?? '')
  const [content, setContent] = useState(restored?.content ?? initial?.content ?? '')
  const [contentFormat, setContentFormat] = useState<ContentFormat>(restored?.contentFormat ?? defaultFormat)
  const [pollVisibility, setPollVisibility] = useState<Visibility>(restored?.pollVisibility ?? 'PUBLIC')
  const [pollMode, setPollMode] = useState<SelectionMode>(restored?.pollMode ?? 'SINGLE')
  const [requestedPollDeadline, setPollDeadline] = useState(restored?.pollDeadline ?? defaultDeadline)
  const [pollCustomDeadline, setPollCustomDeadline] = useState(restored?.pollCustomDeadline ?? !!restored?.pollDeadline)
  const [pollOptions, setPollOptions] = useState(restored?.pollOptions ?? ['', ''])
  const firstPollDate = todayInSeoul(1)
  const [pollDateOptions, setPollDateOptions] = useState(() => [...new Set(restored?.pollDateOptions?.filter(date => date >= firstPollDate) ?? [])].slice(0, 10).sort())
  const [pollOptionKind, setPollOptionKind] = useState<'text' | 'date'>(restored?.pollOptionKind ?? 'text')
  const choices = pollOptionKind === 'date' ? pollDateOptions.filter(date => date >= firstPollDate) : pollOptions
  const earliestDate = pollOptionKind === 'date' ? choices[0] : undefined
  const latestDeadline = earliestDate ? seoulDateTime(Date.parse(earliestDate + 'T00:00:00+09:00') - fiveMinutes) : undefined
  const selectedDeadline = pollCustomDeadline ? requestedPollDeadline : defaultDeadline
  const pollDeadline = latestDeadline && selectedDeadline > latestDeadline ? latestDeadline : selectedDeadline
  const [validation, setValidation] = useState(''), [saved, setSaved] = useState(false)
  const [destination, setDestination] = useState<number | null>(null)
  const saveNavigationStarted = useRef(false)
  const [original] = useState(() => JSON.stringify({
    category: defaultCategory, title: initial?.title ?? '', content: initial?.content ?? '',
    contentFormat: defaultFormat, pollEnabled, pollVisibility: 'PUBLIC', pollMode: 'SINGLE',
    pollDeadline: defaultDeadline, pollCustomDeadline: false, pollOptions: ['', ''], pollOptionKind: 'text', pollDateOptions: [],
  }))
  const snapshot = { category, title, content, contentFormat, pollEnabled,
    pollVisibility, pollMode, pollDeadline, pollCustomDeadline, pollOptions, pollOptionKind, pollDateOptions }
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
        category, title, content, contentFormat, editRevision, pollVisibility, pollMode,
        pollDeadline, pollCustomDeadline, pollOptions, pollOptionKind, pollDateOptions,
      })
    }
    window.addEventListener(AUTH_INVALID, preserveOnTokenExpiry)
    return () => window.removeEventListener(AUTH_INVALID, preserveOnTokenExpiry)
  }, [draftKey, dirty, session, category, title, content, contentFormat, editRevision,
    pollVisibility, pollMode, pollDeadline, pollCustomDeadline, pollOptions, pollOptionKind, pollDateOptions])
  const save = useMutation({ mutationFn: async () => {
    const poll: PollCreation | undefined = !initial && pollEnabled ? {
      visibility: pollVisibility,
      selectionMode: pollMode,
      optionKind: pollOptionKind,
      closesAt: new Date(pollDeadline + ':00+09:00').toISOString(),
      options: choices.map(value => value.trim()),
    } : undefined
    const body = { categoryId: Number(category), title: title.trim(), content, contentFormat, ...(poll ? { poll } : {}) }
    const result = initial ? await boardApi.update(session!, initial.postId, { ...body, editRevision }) : await boardApi.create(session!, body)
    setSaved(true)
    clearPostRecoveryDraft(draftKey)
    // 저장 완료 상태가 렌더된 다음 이동해 미저장 경고가 다시 나오지 않도록 합니다.
    await refreshPosts(client, key)
    return result.postId
  }, onSuccess: id => setDestination(id), onError: error => {
    if (error instanceof ApiError && error.code === 'POST_EDIT_CONFLICT') {
      setNeedsReview(true)
      void latest.refetch()
    }
  } })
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

  const bodyField = <div className="board-composer-field post-body-field">
          <label htmlFor="post-content" className="board-composer-required">본문</label>
          <FormatEditor content={content} format={contentFormat} disabled={save.isPending}
            onChange={draft => { setContent(draft.content); setContentFormat(draft.format) }} />
        </div>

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
          const trimmed = choices.map(value => value.trim())
          const closes = new Date(pollDeadline + ':00+09:00')
          if (latestDeadline && Date.parse(latestDeadline + ':00+09:00') < deadlineMinimum(Date.now())) {
            setValidation('최소 2시간 동안 투표할 수 있도록 가장 이른 날짜를 변경해 주세요.')
            return
          }
          if (trimmed.length < 2 || trimmed.length > 10 || trimmed.some(value => !value || value.length > 100) ||
            new Set(trimmed.map(value => value.toLowerCase())).size !== trimmed.length ||
            !pollDeadline || !Number.isFinite(closes.getTime()) || closes.getTime() < deadlineMinimum(Date.now()) || closes.getTime() > deadlineMaximum(Date.now())) {
            setValidation('선택지는 2~10개로 중복 없이 입력하고, 마감은 지금부터 2시간 이상 7일 이내로 설정해 주세요.')
            return
          }
        }
        if (!save.isPending && !saved) { setValidation(''); save.mutate() }
      }}>
        {!pollEnabled && <div className="board-composer-field">
          <label htmlFor="board-category" className="board-composer-required">카테고리</label>
          <select id="board-category" required value={category} onChange={e => setCategory(e.target.value)} disabled={save.isPending}>
            <option value="">카테고리를 선택하세요</option>
            {categories.map(c => <option key={c.categoryId} value={c.categoryId}>{categoryLabel(c.name)}</option>)}
          </select>
        </div>}
        <div className="board-composer-field">
          <label htmlFor="board-title" className="board-composer-required">제목</label>
          <input id="board-title" required maxLength={200} value={title} onChange={e => setTitle(e.target.value)}
            disabled={save.isPending} placeholder={pollEnabled ? '투표 제목을 입력해 주세요.' : '게시글 제목을 입력해 주세요.'} />
        </div>
        {!pollEnabled && bodyField}
        {pollEnabled && <>
          <div className="board-composer-main">
          {bodyField}
          <div className="board-poll-options-editor">
            <div className="board-composer-section-title">
              <h2>선택지</h2>
              <span className="muted small-text">{pollOptionKind === 'date' ? '날짜 2~10개' : '2~10개 · 각 100자 이내'}</span>
            </div>
            <fieldset className="board-composer-radio-group">
              <legend>선택지 유형</legend>
              <div className="board-composer-choice-grid">
                <label className="board-composer-choice"><input type="radio" name="board-poll-option-kind" checked={pollOptionKind === 'text'}
                  disabled={save.isPending} onChange={() => setPollOptionKind('text')}/>텍스트</label>
                <label className="board-composer-choice"><input type="radio" name="board-poll-option-kind" checked={pollOptionKind === 'date'}
                  disabled={save.isPending} onChange={() => setPollOptionKind('date')}/>날짜</label>
              </div>
            </fieldset>
            <p className="board-composer-option-count" aria-live="polite">현재 {choices.length}/10개</p>
            {pollOptionKind === 'date' ? <div className="board-poll-date-selection">
              <p className="muted small-text">내일부터 날짜를 2~10개 선택하세요. 선택한 날짜를 다시 누르면 해제됩니다.</p>
              <CalendarDaysPicker label="선택지 달력" minDate={firstPollDate} selected={choices} atLimit={choices.length >= 10}
                disabled={save.isPending} onSelect={date => setPollDateOptions(current => {
                  const available = current.filter(value => value >= firstPollDate)
                  if (available.includes(date)) return available.filter(value => value !== date)
                  return available.length < 10 ? [...available, date].sort() : available
                })}/>
              <ul className="board-poll-picked-dates" aria-label="선택한 날짜">
                {choices.map(date => <li key={date}><button type="button" className="button small"
                  aria-label={date + ' 선택 해제'} disabled={save.isPending}
                  onClick={() => setPollDateOptions(current => current.filter(value => value !== date))}>
                  {dateOptionLabel(date)} ×
                </button></li>)}
              </ul>
            </div> : <>
              {pollOptions.map((value, i) => <div className="board-poll-option-row" key={i}>
                <span className="board-composer-option-number" aria-hidden="true">{i + 1}</span>
                <input aria-label={'선택지 ' + (i + 1)} required maxLength={100}
                  placeholder={'선택지 ' + (i + 1)} disabled={save.isPending} value={value}
                  onChange={event => setPollOptions(values => values.map((v, j) => j === i ? event.target.value : v))}/>
                <button type="button" className="button small board-composer-remove" aria-label={'선택지 ' + (i + 1) + ' 삭제'}
                  disabled={pollOptions.length <= 2 || save.isPending}
                  onClick={() => setPollOptions(values => values.filter((_, j) => j !== i))}>삭제</button>
              </div>)}
              <button type="button" className="button board-composer-add" disabled={pollOptions.length >= 10 || save.isPending}
                onClick={() => setPollOptions(values => [...values, ''])}><Plus size={17}/> 선택지 추가</button>
            </>}
          </div>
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
                    <span><strong>익명 투표</strong><small>응답자 이름을 숨겨요.</small></span>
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
              <VotingDeadline value={pollDeadline} onChange={setPollDeadline} disabled={save.isPending}
                latest={latestDeadline ? Date.parse(latestDeadline + ':00+09:00') : undefined}
                custom={pollCustomDeadline} onCustomChange={enabled => {
                  setPollCustomDeadline(enabled)
                  if (!enabled) setPollDeadline(defaultDeadline)
                }}/>
              <p className="muted small-text">최소 2시간 · 기본 3일 · 최대 7일{earliestDate && ' · 가장 이른 선택일 전날 23:55까지'}</p>
            </fieldset>
          </div>
          <p className="board-composer-notice">투표 생성 후에는 선택지와 투표 유형을 변경할 수 없습니다.</p>
        </>}
        {validation && <p role="alert" className="feedback error">{validation}</p>}
        {needsReview ? <section className="card" aria-label="최신 게시글">
          <p role="alert">다른 편집에서 게시글을 변경했습니다. 작성 중인 내용은 그대로입니다.</p>
          {latest.isFetching ? <Loading /> : latest.error ? <Feedback error={latest.error} retry={() => void latest.refetch()} />
            : latest.data && <>
              <h2>{latest.data.title}</h2>
              <p>{categoryLabel(latest.data.categoryName)}</p>
              <FormattedContent content={latest.data.content} format={latest.data.contentFormat} />
              <button type="button" className="button" onClick={() => {
                setEditRevision(latest.data!.editRevision)
                setNeedsReview(false)
                save.reset()
              }}>최신 원문을 확인하고 내 초안 계속 편집</button>
            </>}
        </section> : save.error && <Feedback error={save.error} />}
        <div className="post-form-actions">
          <Link className="button" to={returnPath} {...returnOptions}>취소</Link>
          <button className="button primary" disabled={save.isPending || saved || needsReview}>
            {save.isPending ? '저장 중…' : pollEnabled ? '투표 등록' : '게시글 저장'}
          </button>
        </div>
      </form>}
  </section>
}
