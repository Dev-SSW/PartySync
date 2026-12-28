import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Send, RefreshCw, Vote } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { chatApi, type ChatMessage } from './api'
import { useGroupSession } from '../member/Auth'
import { AdaptivePanel } from '../../components/AdaptivePanel'
import { Feedback, Loading } from '../../components/Feedback'
import { TargetReportDialog, type ReportTargetType } from '../support/TargetReportDialog'
import { isAndroidStandalonePwa } from '../pwa/navigation'
import { useUnsaved } from '../../hooks/useUnsaved'
import './chat.css'

function useVisibility() {
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible')
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === 'visible')
    document.addEventListener('visibilitychange', update)
    return () => document.removeEventListener('visibilitychange', update)
  }, [])
  return visible
}
function mergeMessages(previous: ChatMessage[], incoming: ChatMessage[]) {
  if (!incoming.length) return previous
  const map = new Map(previous.map(message => [message.messageId, message]))
  for (const message of incoming) map.set(message.messageId, message)
  return [...map.values()].sort((a,b) => a.messageId - b.messageId)
}

export function PartyChat() {
  const { session, key } = useGroupSession()
  const [localOpen, setLocalOpen] = useState(false)
  const location = useLocation(), navigate = useNavigate()
  const androidPwa = isAndroidStandalonePwa()
  const open = androidPwa ? new URLSearchParams(location.search).get('chat') === '1' : localOpen
  const visible = useVisibility()
  const trigger = useRef<HTMLButtonElement>(null)
  const draftRef = useRef('')
  const localOpenedAt = useRef<string | null>(null)
  const routeIdentity = location.pathname + location.search + '|' + location.key
  const client = useQueryClient()
  // Close the non-standalone panel only after an actual router location change.
  // A blocked navigation leaves location unchanged, so the panel and draft remain.
  useEffect(() => {
    if (!androidPwa && localOpen && localOpenedAt.current !== null &&
        localOpenedAt.current !== routeIdentity) {
      setLocalOpen(false)
      localOpenedAt.current = null
      draftRef.current = ''
    }
  }, [androidPwa, localOpen, routeIdentity])
  const countKey = [...key, 'chat', 'unread']
  function openChat() {
    if (!androidPwa) {
      localOpenedAt.current = routeIdentity
      setLocalOpen(true)
      return
    }
    if (open) return
    const params = new URLSearchParams(location.search)
    params.set('chat', '1')
    const currentIndex = window.history.state?.idx
    const anchor = Number.isSafeInteger(currentIndex) && currentIndex >= 0
      ? { path: location.pathname, index: currentIndex + 1 } : null
    navigate({ pathname: location.pathname, search: '?' + params.toString() },
      { state: { ...(location.state && typeof location.state === 'object' ? location.state : {}),
        partySyncChatAnchor: anchor } })
  }
  function closeChat() {
    if (!androidPwa) {
      if (draftRef.current.trim() && !window.confirm('작성 중인 채팅 메시지가 삭제됩니다. 닫을까요?')) return
      setLocalOpen(false)
      localOpenedAt.current = null
      draftRef.current = ''
    } else {
      const state = location.state as { partySyncChatAnchor?: { path: string; index: number } | null } | null
      const anchor = state?.partySyncChatAnchor
      if (anchor && anchor.path === location.pathname && anchor.index === window.history.state?.idx) {
        navigate(-1)
      } else {
        const params = new URLSearchParams(location.search)
        params.delete('chat')
        navigate({ pathname: location.pathname, search: params.toString() ? '?' + params.toString() : '' },
          { replace: true, state: location.state })
      }
    }
    void client.invalidateQueries({ queryKey: countKey })
  }
  // Only small unread-count metadata is polled while the panel is closed.
  const unread = useQuery({
    queryKey: countKey, queryFn: () => chatApi.unread(session!),
    enabled: !open && visible, refetchInterval: !open && visible ? 60000 : false,
    refetchOnWindowFocus: true,
  })
  const count = typeof unread.data?.count === 'number' ? unread.data.count : 0
  return <>
    <button type="button" ref={trigger} className="party-chat-trigger"
      aria-label={count ? '파티 대화방, 읽지 않은 메시지 ' + count + '개' : '파티 대화방'}
      aria-haspopup="dialog" aria-expanded={open}
      onClick={openChat}>
      <MessageCircle size={20}/>
      {count > 0 && <span className="party-chat-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </button>
    {open && <AdaptivePanel historyManaged={androidPwa} title="파티 공용 대화방" anchor={trigger.current} placement="right"
      onClose={closeChat}>
      <ChatConversation key={session!.revision} visible={visible}
        onDraftChange={value => { draftRef.current = value }}
        onPollLinkClick={(event, postId) => {
          const sameRoute = !androidPwa &&
            location.pathname === '/groups/' + session!.groupId + '/posts/' + postId && !location.search
          if (sameRoute && draftRef.current.trim() &&
            !event.defaultPrevented && event.button === 0 &&
            !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey &&
            !window.confirm('작성 중인 채팅 메시지가 저장되지 않았습니다. 이동할까요?'))
            event.preventDefault()
        }}/>
    </AdaptivePanel>}
  </>
}

function ChatConversation({ visible, onDraftChange, onPollLinkClick }: {
  visible: boolean
  onDraftChange: (value: string) => void
  onPollLinkClick: (event: ReactMouseEvent<HTMLAnchorElement>, postId: number) => void
}) {
  const { session, me, key } = useGroupSession()
  const client = useQueryClient()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const displayedMessages = useRef(messages)
  displayedMessages.current = messages
  const [hasOlder, setHasOlder] = useState(false)
  const [draft, setDraft] = useState('')
  useUnsaved(!!draft.trim(), '작성 중인 채팅 메시지가 저장되지 않았습니다. 이동할까요?')
  const [activeReportMenu,setActiveReportMenu] = useState<number|null>(null)
  const [reportTarget,setReportTarget] = useState<{targetType:ReportTargetType;targetId:number;targetLabel:string}|null>(null)
  const [clientMessageId, setClientMessageId] = useState(() => crypto.randomUUID())
  const [olderError, setOlderError] = useState<unknown>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  // Only server-fetched pages may advance this cursor. An optimistic own-send
  // response may have an ID beyond messages we have not fetched yet.
  const fetchedCursor = useRef(0)
  const [confirmedCursor, setConfirmedCursor] = useState(0)
  const [initialReady, setInitialReady] = useState(false)
  // Keep the server-acknowledged cursor separate from the highest fetched ID.
  // Only one read acknowledgement may be in flight, so an older failure can
  // never overwrite a newer successful acknowledgement.
  const acknowledgedReadCursor = useRef(0)
  const readInFlight = useRef<AbortController | null>(null)
  const latestConfirmedCursor = useRef(0)
  const [readWakeup, setReadWakeup] = useState(0)
  const olderAbort = useRef<AbortController | null>(null)
  const list = useRef<HTMLDivElement>(null)
  const initial = useQuery({
    queryKey: [...key, 'chat', 'latest'], queryFn: ({ signal }) => chatApi.messages(session!, undefined, signal),
    // Chat content is subject to six-month expiry. Never reuse an old page
    // after closing/reopening the panel.
    staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false,
  })
  useEffect(() => {
    if (!initial.data) return
    setMessages(previous => mergeMessages(previous, initial.data!.content))
    setHasOlder(initial.data.hasMore)
    fetchedCursor.current = Math.max(
      fetchedCursor.current, initial.data.content.at(-1)?.messageId ?? 0,
    )
    setConfirmedCursor(fetchedCursor.current)
    setInitialReady(true)
  }, [initial.data])
  useEffect(() => () => {
    olderAbort.current?.abort()
    readInFlight.current?.abort()
  }, [])
  useEffect(() => {
    if (!visible) readInFlight.current?.abort()
  }, [visible])
  // Delta polling starts only after initial 50 messages are loaded, and pauses
  // when the browser tab is in the background or when this panel is unmounted.
  const delta = useQuery({
    queryKey: [...key, 'chat', 'delta'],
    gcTime: 0,
    enabled: initial.isSuccess && initialReady && visible,
    queryFn: async ({ signal }) => {
      const collected: ChatMessage[] = []
      let cursor = fetchedCursor.current
      for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
        const page = cursor > 0
          ? await chatApi.messages(session!, { after: cursor }, signal)
          : await chatApi.messages(session!, undefined, signal)
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError')
        collected.push(...page.content)
        if (page.content.length) cursor = page.content.at(-1)!.messageId
        if (!page.hasMore || !page.content.length) break
      }
      return { messages: collected, cursor }
    },
    refetchInterval: visible ? 20000 : false,
    refetchOnWindowFocus: true,
  })
  useEffect(() => {
    if (!delta.data) return
    if (delta.data.messages.length)
      setMessages(previous => mergeMessages(previous, delta.data!.messages))
    fetchedCursor.current = Math.max(fetchedCursor.current, delta.data.cursor)
    setConfirmedCursor(fetchedCursor.current)
  }, [delta.data])
  useEffect(() => {
    if (!visible) void client.cancelQueries({ queryKey: [...key, 'chat', 'delta'] })
  }, [visible, client, key])
  const messageState = useQuery({
    queryKey: [...key, 'chat', 'state'],
    gcTime: 0, retry: false, enabled: visible && initialReady && messages.length > 0,
    refetchInterval: visible ? 60_000 : false, refetchOnWindowFocus: true,
    queryFn: async ({ signal }) => {
      const ids = displayedMessages.current.map(message => message.messageId)
      const authors: Record<number, string> = {}
      for (let offset = 0; offset < ids.length; offset += 200) {
        const batch = await chatApi.state(session!, ids.slice(offset, offset + 200), signal)
        for (const state of batch) authors[state.messageId] = state.authorNickname
      }
      return { ids, authors }
    },
  })
  useEffect(() => {
    const checked = messageState.data
    if (!checked) return
    const ids = new Set(checked.ids)
    setMessages(previous => previous.flatMap(message => {
      if (!ids.has(message.messageId)) return [message]
      const authorNickname = checked.authors[message.messageId]
      if (authorNickname === undefined) return []
      return [authorNickname === message.authorNickname ? message : { ...message, authorNickname }]
    }))
  }, [messageState.data])
  useEffect(() => {
    if (!visible) void client.cancelQueries({ queryKey: [...key, 'chat', 'state'] })
  }, [visible, client, key])
  // An acknowledged cursor advances only after the server confirms the PUT.
  // On failure, leave the target pending and retry after the next successful
  // delta fetch (dataUpdatedAt changes even when no new messages arrive).
  // No retry timers or requests survive panel unmount/backgrounding.
  latestConfirmedCursor.current = confirmedCursor
  useEffect(() => {
    if (!visible || !confirmedCursor ||
        confirmedCursor <= acknowledgedReadCursor.current || readInFlight.current) return
    const target = confirmedCursor
    const controller = new AbortController()
    readInFlight.current = controller
    let succeeded = false
    void chatApi.read(session!, target, controller.signal).then(() => {
      if (controller.signal.aborted) return
      acknowledgedReadCursor.current = Math.max(acknowledgedReadCursor.current, target)
      succeeded = true
      void client.invalidateQueries({ queryKey: [...key, 'chat', 'unread'] })
    }).catch(() => {
      // A transient error leaves the cursor unacknowledged. The next
      // successful delta poll retries it; repeated failures do not busy-loop.
    }).finally(() => {
      if (readInFlight.current === controller) readInFlight.current = null
      // If newer messages arrived while this request was in flight,
      // acknowledge them promptly after this successful request settles.
      if (succeeded && !controller.signal.aborted &&
          latestConfirmedCursor.current > acknowledgedReadCursor.current)
        setReadWakeup(value => value + 1)
    })
  }, [confirmedCursor, visible, delta.dataUpdatedAt, readWakeup, client, key, session])
  const last = messages.at(-1)?.messageId || 0
  const send = useMutation({
    mutationFn: () => chatApi.send(session!, draft.trim(), clientMessageId),
    onSuccess: message => {
      setMessages(previous => mergeMessages(previous,[message]))
      setDraft('')
      onDraftChange('')
      setClientMessageId(crypto.randomUUID())
      void client.invalidateQueries({ queryKey: [...key, 'chat', 'unread'] })
    },
  })
  async function older() {
    const first = messages[0]?.messageId
    if (!first || loadingOlder) return
    const controller = new AbortController()
    olderAbort.current = controller
    setLoadingOlder(true); setOlderError(null)
    try {
      const page = await chatApi.messages(session!, { before: first }, controller.signal)
      if (controller.signal.aborted) return
      setMessages(previous => mergeMessages(previous,page.content))
      setHasOlder(page.hasMore)
    } catch (error) {
      if (!controller.signal.aborted) setOlderError(error)
    } finally {
      if (olderAbort.current === controller) olderAbort.current = null
      if (!controller.signal.aborted) setLoadingOlder(false)
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!send.isPending && draft.trim() && draft.trim().length <= 500) send.mutate()
  }
  useEffect(() => {
    if (!list.current) return
    const node = list.current
    if (node.scrollHeight - node.scrollTop - node.clientHeight < 200 || node.scrollTop === 0) {
      node.scrollTop = node.scrollHeight
    }
  }, [last])
  return <div className="party-chat-root">
    <p className="party-chat-policy">일정 조율을 위한 파티 대화방 · 메시지는 6개월 후 자동 삭제됩니다.</p>
    <div className="party-chat-list" ref={list} role="log" aria-label="파티 메시지" aria-live="polite">
      {initial.isPending && <Loading/>}
      {initial.error && <Feedback error={initial.error} retry={() => void initial.refetch()}/>}
      {hasOlder && <button type="button" className="button small chat-more" disabled={loadingOlder}
        onClick={() => void older()}>{loadingOlder ? '불러오는 중…' : '이전 메시지 50개 보기'}</button>}
      {olderError !== null && <Feedback error={olderError} retry={() => void older()}/>}
      {!initial.isPending && !initial.error && messages.length===0 &&
        <p className="party-chat-empty">아직 대화가 없습니다. 첫 메시지를 남겨보세요.</p>}
      {messages.map(message => <article key={message.messageId}
        className={'party-chat-message ' + (message.messageType === 'BOARD_POLL' ? 'system' : message.authorMemberId === me.data?.memberId ? 'own' : '')}>
        <div className="party-chat-byline">
          {message.messageType !== 'BOARD_POLL' && message.authorMemberId !== me.data?.memberId
            ? <button type="button" className="party-chat-author" aria-label={`${message.authorNickname} 신고 메뉴`}
                aria-expanded={activeReportMenu===message.messageId}
                onClick={()=>setActiveReportMenu(prev=>prev===message.messageId?null:message.messageId)}>{message.authorNickname}</button>
            : <strong>{message.authorNickname}</strong>}
          <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString('ko-KR', {hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})}</time>
        </div>
        <p>{message.messageType === 'BOARD_POLL' && <Vote size={16} aria-hidden="true" />} {message.content}</p>
        {message.messageType === 'BOARD_POLL'
          ? message.targetPostId
            ? <Link className="button small chat-system-poll-link"
                onClick={event => onPollLinkClick(event, message.targetPostId!)}
                to={`/groups/${session!.groupId}/posts/${message.targetPostId}`}>투표 확인</Link>
            : <span className="muted small-text">삭제된 투표입니다.</span>
          : null}
        {message.messageType !== 'BOARD_POLL' && activeReportMenu===message.messageId&&message.authorMemberId!==me.data?.memberId&&
          <div className="party-chat-report-options" role="group" aria-label={`${message.authorNickname} 신고 항목`}>
            <button type="button" className="button small" onClick={()=>{setActiveReportMenu(null);setReportTarget({targetType:'MEMBER',targetId:message.authorMemberId,targetLabel:`파티원: ${message.authorNickname}`})}}>이 사용자 신고</button>
            <button type="button" className="button small" onClick={()=>{setActiveReportMenu(null);setReportTarget({targetType:'CHAT',targetId:message.messageId,targetLabel:`${message.authorNickname}님의 채팅 메시지`})}}>이 메시지 신고</button>
          </div>}
      </article>)}
    </div>
    {delta.error && <p className="party-chat-warning" role="alert">새 메시지를 불러오지 못했어요.
      <button type="button" className="button small" onClick={() => void delta.refetch()}><RefreshCw size={14}/>다시 조회</button></p>}
    <form className="party-chat-compose" onSubmit={submit}>
      <label htmlFor="party-chat-input">메시지 작성</label>
      <textarea id="party-chat-input" rows={2} maxLength={500} value={draft} disabled={send.isPending}
        placeholder="모임 일정을 이야기해 보세요."
        onChange={event => {setDraft(event.target.value); onDraftChange(event.target.value); setClientMessageId(crypto.randomUUID())}}
        onKeyDown={event => {
          if (event.key==='Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            if (draft.trim() && !send.isPending) send.mutate()
          }
        }}/>
      <div className="party-chat-actions">
        <span>{draft.length}/500 · Enter 전송 / Shift+Enter 줄바꿈</span>
        <button className="button primary" type="submit" disabled={!draft.trim() || draft.trim().length>500 || send.isPending}>
          <Send size={16}/>{send.isPending?'전송 중…':'보내기'}</button>
      </div>
      {send.error && <Feedback error={send.error}/>}
    </form>
    {reportTarget&&<TargetReportDialog key={reportTarget.targetType+reportTarget.targetId}
      {...reportTarget} onClose={()=>setReportTarget(null)}/>}
  </div>
}
