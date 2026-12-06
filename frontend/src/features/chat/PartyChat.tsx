import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageCircle, Send, RefreshCw } from 'lucide-react'
import { chatApi, type ChatMessage } from './api'
import { useGroupSession } from '../member/Auth'
import { AdaptivePanel } from '../../components/AdaptivePanel'
import { Feedback, Loading } from '../../components/Feedback'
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
  const [open, setOpen] = useState(false)
  const visible = useVisibility()
  const trigger = useRef<HTMLButtonElement>(null)
  const client = useQueryClient()
  const countKey = [...key, 'chat', 'unread']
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
      onClick={() => setOpen(true)}>
      <MessageCircle size={20}/>
      {count > 0 && <span className="party-chat-count" aria-hidden="true">{count > 99 ? '99+' : count}</span>}
    </button>
    {open && <AdaptivePanel title="파티 공용 대화방" anchor={trigger.current} placement="right"
      onClose={() => {setOpen(false); void client.invalidateQueries({ queryKey: countKey })}}>
      <ChatConversation key={session!.revision} onClose={() => setOpen(false)} visible={visible}/>
    </AdaptivePanel>}
  </>
}

function ChatConversation({ visible }: { visible: boolean; onClose: () => void }) {
  const { session, me, key } = useGroupSession()
  const client = useQueryClient()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [hasOlder, setHasOlder] = useState(false)
  const [draft, setDraft] = useState('')
  const [clientMessageId, setClientMessageId] = useState(() => crypto.randomUUID())
  const [olderError, setOlderError] = useState<unknown>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const newest = useRef(0)
  const readCursor = useRef(0)
  const list = useRef<HTMLDivElement>(null)
  const initial = useQuery({
    queryKey: [...key, 'chat', 'latest'], queryFn: () => chatApi.messages(session!),
    // Chat content is subject to six-month expiry. Never reuse an old page
    // after closing/reopening the panel.
    staleTime: 0, gcTime: 0, refetchOnMount: 'always', refetchOnWindowFocus: false,
  })
  useEffect(() => {
    if (!initial.data) return
    setMessages(previous => mergeMessages(previous, initial.data!.content))
    setHasOlder(initial.data.hasMore)
  }, [initial.data])
  useEffect(() => { newest.current = messages.at(-1)?.messageId || newest.current }, [messages])
  // Delta polling starts only after initial 50 messages are loaded, and pauses
  // when the browser tab is in the background or when this panel is unmounted.
  const delta = useQuery({
    queryKey: [...key, 'chat', 'delta'],
    gcTime: 0,
    enabled: initial.isSuccess && visible,
    queryFn: async () => {
      const collected: ChatMessage[] = []
      let cursor = newest.current
      for (let pageNumber = 0; pageNumber < 10; pageNumber++) {
        const page = cursor > 0 ? await chatApi.messages(session!, { after: cursor }) :
          await chatApi.messages(session!)
        collected.push(...page.content)
        if (page.content.length) cursor = page.content.at(-1)!.messageId
        if (!page.hasMore || !page.content.length) break
      }
      return collected
    },
    refetchInterval: visible ? 20000 : false,
    refetchOnWindowFocus: true,
  })
  useEffect(() => {
    if (delta.data?.length) setMessages(previous => mergeMessages(previous, delta.data!))
  }, [delta.data])
  const last = messages.at(-1)?.messageId || 0
  useEffect(() => {
    if (!visible || !last || last <= readCursor.current) return
    readCursor.current = last
    void chatApi.read(session!, last).then(() =>
      client.invalidateQueries({ queryKey: [...key, 'chat', 'unread'] })
    ).catch(() => { readCursor.current = 0 })
  }, [last, visible, client, key, session])
  const send = useMutation({
    mutationFn: () => chatApi.send(session!, draft.trim(), clientMessageId),
    onSuccess: message => {
      setMessages(previous => mergeMessages(previous,[message]))
      setDraft('')
      setClientMessageId(crypto.randomUUID())
      void client.invalidateQueries({ queryKey: [...key, 'chat', 'unread'] })
    },
  })
  async function older() {
    const first = messages[0]?.messageId
    if (!first || loadingOlder) return
    setLoadingOlder(true); setOlderError(null)
    try {
      const page = await chatApi.messages(session!, { before: first })
      setMessages(previous => mergeMessages(previous,page.content))
      setHasOlder(page.hasMore)
    } catch (error) { setOlderError(error) }
    finally { setLoadingOlder(false) }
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
        className={'party-chat-message ' + (message.authorMemberId === me.data?.memberId ? 'own' : '')}>
        <div className="party-chat-byline">
          <strong>{message.authorNickname}</strong>
          <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString('ko-KR', {hour:'2-digit',minute:'2-digit',timeZone:'Asia/Seoul'})}</time>
        </div>
        <p>{message.content}</p>
      </article>)}
    </div>
    {delta.error && <p className="party-chat-warning" role="alert">새 메시지를 불러오지 못했어요.
      <button type="button" className="button small" onClick={() => void delta.refetch()}><RefreshCw size={14}/>다시 조회</button></p>}
    <form className="party-chat-compose" onSubmit={submit}>
      <label htmlFor="party-chat-input">메시지 작성</label>
      <textarea id="party-chat-input" rows={2} maxLength={500} value={draft} disabled={send.isPending}
        placeholder="모임 일정을 이야기해 보세요."
        onChange={event => {setDraft(event.target.value); setClientMessageId(crypto.randomUUID())}}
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
  </div>
}
