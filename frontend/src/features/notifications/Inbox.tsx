import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, CalendarDays, MessageSquare, Pin } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { canPopPwaDetail, isAndroidStandalonePwa, pwaDetailOrigin } from '../pwa/navigation'
import { usePwaParentLink } from '../pwa/usePwaParentLink'
import { api, request, type Credentials } from '../../api/client'
import { accountApi } from '../../api/account'
import { useAccount } from '../account/AccountAuth'
import { useAuth } from '../member/Auth'
import { usePartyList, type Party } from '../party/usePartyList'
import { usePartyEntry } from '../party/usePartyEntry'
import { useMobile } from '../../hooks/useMobile'
import { AdaptivePanel } from '../../components/AdaptivePanel'
import { Feedback, Loading } from '../../components/Feedback'
import './inbox.css'

export interface NotificationItem { notificationId: number; groupId: number; type: 'SCHEDULE' | 'COMMENT' | 'NOTICE' | 'RECRUITMENT' | 'BOARD_POLL' | 'CHAT'; title: string; body: string; targetId: number | null; commentId: number | null; targetDate: string | null; createdAt: string; readAt: string | null; eventCount?: number; latestEventAt?: string }
interface NotificationPage { content: NotificationItem[]; page: number; size: number; totalElements: number; hasNext: boolean }
const base = '/members/me/notifications'
export const notificationApi = {
 list: (auth: Credentials, page = 0, size = 20, unreadOnly = false) =>
  request<NotificationPage>(base + '?page=' + page + '&size=' + size + (unreadOnly ? '&unreadOnly=true' : ''), { auth }),
 count: (auth: Credentials) => request<{ count: number }>(base + '/unread-count', { auth }),
 read: (auth: Credentials, id: number) => request<void>(base + '/' + id + '/read', { auth, method: 'PATCH' }),
 readAll: (auth: Credentials) => request<void>(base + '/read-all', { auth, method: 'PATCH' }),
}
function useInboxAccess(party: Party) {
 const { sessions } = useAuth(), account = useAccount(), client = useQueryClient()
 const session = sessions.find(s => s.groupId === party.groupId && (party.kind === 'guest' ? !s.accountUserId : s.accountUserId === account.account?.user.userId))
 const credentials = async (): Promise<Credentials> => {
  if (session && (!session.expiresAt || Date.parse(session.expiresAt) > Date.now())) return session
  if (party.kind === 'account' && account.credentials) {
   const value = await client.fetchQuery({
    queryKey: ['account', account.account?.revision, 'inbox-session', party.groupId],
    queryFn: () => accountApi.enter(account.credentials!, party.groupId),
    // List/count observers and later polls share one session, bounded by its actual expiry.
    staleTime: query => Math.max(0, Date.parse(query.state.data?.expiresAt || '') - Date.now() - 5000) || 0,
   })
   return { groupId: party.groupId, token: value.memberAccessToken }
  }
  throw new Error('Session required')
 }
 return { credentials, key: (party.kind === 'account' && !session ? ['account', account.account?.revision, 'inbox', party.groupId] : ['group', party.groupId, session?.revision, 'inbox']) as readonly unknown[] }
}
const labels = { SCHEDULE: '일정', COMMENT: '댓글', NOTICE: '공지', RECRUITMENT: '모임 모집', BOARD_POLL: '게시판 투표', CHAT: '대화' }
const icons = { SCHEDULE: CalendarDays, COMMENT: MessageSquare, NOTICE: Pin, RECRUITMENT: CalendarDays, BOARD_POLL: MessageSquare, CHAT: MessageSquare }
export function NotificationList({ party, compact = false, onNavigate }: { party: Party; compact?: boolean; onNavigate?: () => void }) {
 const { credentials, key } = useInboxAccess(party), client = useQueryClient(), enter = usePartyEntry(), navigate = useNavigate()
 const [page, setPage] = useState(0)
 const [unreadOnly, setUnreadOnly] = useState(false)
 const unreadCount=useQuery({
  queryKey:[...key,'count'], enabled:!compact,
  queryFn:async()=>notificationApi.count(await credentials()), retry:false, refetchInterval:30000,
 })
 const query = useQuery({ queryKey: [...key, 'list', compact ? 'recent' : page, unreadOnly ? 'unread' : 'all'],
  queryFn: async () => notificationApi.list(await credentials(), compact ? 0 : page, compact ? 5 : 20, !compact && unreadOnly),
  retry: false, refetchInterval: 30000 })
 const refresh = () => client.invalidateQueries({ predicate: query => query.queryKey.includes('inbox') && (
  (query.queryKey[0] === 'group' && query.queryKey[1] === party.groupId) ||
  (query.queryKey[0] === 'account' && query.queryKey[3] === party.groupId)
 ) })
 const read = useMutation({ mutationFn: async (id: number) => notificationApi.read(await credentials(), id),
  onSuccess:()=>{ if (unreadOnly) setPage(0); void refresh() } })
 const all = useMutation({ mutationFn: async () => notificationApi.readAll(await credentials()),
  onSuccess:()=>{ if (unreadOnly) setPage(0); void refresh() } })
 const open = useMutation({ mutationFn: async (item: NotificationItem) => {
  await enter(party)
  // Valid party entry is required, but a temporary read-receipt failure must not block opening the target.
  try { await notificationApi.read(await credentials(), item.notificationId) }
  catch { /* Keep the notification unread if the read request failed. */ }
  void refresh()
  const groupPath = '/groups/' + item.groupId
  const path = item.type === 'SCHEDULE' ? groupPath + '/calendar' + (item.targetDate ? '?date=' + encodeURIComponent(item.targetDate) : '')
    : item.type === 'RECRUITMENT' && item.targetId ? groupPath + '/recruitments/' + item.targetId
    : (item.type === 'COMMENT' || item.type === 'NOTICE' || item.type === 'BOARD_POLL') && item.targetId
      ? groupPath + '/posts/' + item.targetId + (item.commentId ? '?comment=' + item.commentId : '')
      : groupPath
  onNavigate?.(); navigate(path)
 } })
 return <div className="inbox-section inbox-v2">
  {!compact && <>
    <div className="inbox-toolbar">
      <div className="inbox-party-heading"><h2>{party.name}</h2>{typeof unreadCount.data?.count==='number' && unreadCount.data.count>0 &&
        <span className="inbox-unread-count">미읽음 {unreadCount.data.count}</span>}</div>
      <button type="button" className="button small" disabled={all.isPending||(!unreadCount.data?.count&&!query.data?.content.some(item=>!item.readAt))} onClick={() => all.mutate()}>모두 읽음</button>
    </div>
    <div className="inbox-filter-tabs" role="group" aria-label={party.name+' 알림 보기'}>
      <button type="button" aria-pressed={!unreadOnly} onClick={()=>{setUnreadOnly(false);setPage(0)}}>전체</button>
      <button type="button" aria-pressed={unreadOnly} onClick={()=>{setUnreadOnly(true);setPage(0)}}>미읽음</button>
    </div>
  </>}
  {query.isPending && <Loading />}
  {query.error && <Feedback error={query.error} retry={() => void query.refetch()} />}
  {(read.error || all.error || open.error) && <Feedback error={read.error || all.error || open.error} />}
  {query.data && !query.data.content.length && <div className="inbox-empty"><Bell size={28} />
    <strong>{unreadOnly ? '읽지 않은 알림이 없어요' : '아직 알림이 없어요'}</strong>
    <p className="muted">{unreadOnly ? '전체에서 이전 알림을 확인할 수 있습니다.' : '새로운 일정 변경, 댓글, 공지를 여기서 확인하세요.'}</p>
  </div>}
  <ul className="inbox-list">{query.data?.content.map(item => { const Icon = icons[item.type]; return <li key={item.notificationId} className={item.readAt ? 'is-read' : 'is-unread'}>
   <Icon className="inbox-type-icon" size={21} aria-hidden="true" /><div className="inbox-item-content">
    <button className="inbox-target" disabled={open.isPending} onClick={() => open.mutate(item)}>
      <span className="inbox-meta-line"><span className="inbox-meta">{labels[item.type]}{!item.readAt && <span className="inbox-dot" aria-label="읽지 않음" />}</span>
      <time dateTime={item.latestEventAt ?? item.createdAt}>{new Date(item.latestEventAt ?? item.createdAt).toLocaleString('ko-KR')}</time></span>
      <strong>{item.title}</strong><span className="inbox-body-preview">{item.body}</span>
    </button>
    {!compact && !item.readAt && <button className="button small" disabled={read.isPending} onClick={() => read.mutate(item.notificationId)}>읽음 처리</button>}
   </div></li> })}</ul>
  {!compact && query.data && <div className="actions inbox-pagination"><button className="button small" disabled={page === 0} onClick={() => setPage(p => p - 1)}>이전</button><span>{page + 1} 페이지 · {query.data.totalElements}개</span><button className="button small" disabled={!query.data.hasNext} onClick={() => setPage(p => p + 1)}>다음</button></div>}
 </div>
}
export function InboxPage({ groupId }: { groupId?: number }) {
 const list = usePartyList({ guestGroupId: groupId }), navigate = useNavigate(), location = useLocation()
 const parent = usePwaParentLink(groupId ? '/groups/' + groupId : '/account/groups', true)
 const entryState = {partySyncPwaDetailOrigin:pwaDetailOrigin(location)}
 const parties = groupId ? list.parties.filter(p => p.groupId === groupId) : list.parties
 return <section className="page inbox-page"><div className="inbox-page-heading"><div><button className="button small" onClick={() => {
      if (canPopPwaDetail(location, parent.to)) navigate(-1)
      else navigate(parent.to, {replace:parent.replace})
    }}>돌아가기</button><h1>알림함</h1></div><Link className="button" to={groupId ? '/groups/' + groupId + '/notification-settings' : '/notification-settings'} state={entryState}>알림 설정</Link></div>
  <p className="muted">푸시 수신 여부와 관계없이 알림이 보관됩니다.</p>
  {groupId && <Link to="/notifications" state={entryState}>모든 파티 알림 보기</Link>}
  {list.waiting && <Loading />}{list.error && <Feedback error={list.error} retry={list.retry} />}
  {!list.waiting && !list.error && !parties.length && <div className="card inbox-empty"><Bell size={32} /><h2>참여한 파티가 없어요</h2><Link to="/account/groups">내 파티 확인</Link></div>}
  {parties.map(p => <div className="card" key={p.groupId}><NotificationList party={p} /></div>)}
 </section>
}
function PartyBell({ party }: { party: Party }) {
 const { credentials, key } = useInboxAccess(party), mobile = useMobile(), navigate = useNavigate(), location = useLocation()
 const [open, setOpen] = useState(false), anchor = useRef<HTMLButtonElement>(null)
 const count = useQuery({ queryKey: [...key, 'count'], queryFn: async () => notificationApi.count(await credentials()), retry: false, refetchInterval: 30000 })
 const path = '/groups/' + party.groupId + '/notifications'
 return <><button className="icon-button header-bell" ref={anchor} aria-label="알림함" aria-haspopup={mobile ? undefined : 'dialog'} aria-expanded={open} onClick={() => { if (mobile) {
    if (!isAndroidStandalonePwa()) navigate(path)
    else if (location.pathname !== path) {
      if (canPopPwaDetail(location, path)) navigate(-1)
      else navigate(path, {state:{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}})
    }
  } else setOpen(v => !v) }}><Bell size={22} />{!!count.data?.count && <span className="inbox-count" aria-label={'읽지 않은 알림 ' + count.data.count + '개'}>{count.data.count > 99 ? '99+' : count.data.count}</span>}</button>
  {open && <AdaptivePanel title="최근 알림" anchor={anchor.current} onClose={() => setOpen(false)}><div className="inbox-popover-scroll"><NotificationList party={party} compact onNavigate={() => setOpen(false)} /></div><Link className="button inbox-full-link" to={path} onClick={() => setOpen(false)}>전체 알림함 보기</Link><Link className="inbox-settings-link" to={'/groups/' + party.groupId + '/notification-settings'} onClick={() => setOpen(false)}>알림 설정</Link></AdaptivePanel>}
 </>
}
export function NotificationBell({ groupId }: { groupId?: number }) {
 const { sessions } = useAuth()
 const location = useLocation()
 const session = sessions.find(s => s.groupId === groupId)
 const me = useQuery({ queryKey: session ? ['group', groupId, session.revision, 'me'] : ['absent-group-session', groupId], queryFn: () => api.me(session!), enabled: !!session, staleTime: 30000 })
 const party: Party | undefined = session && me.data && me.data.groupId === groupId && !me.error ? { groupId: groupId!, name: session.name, memberId: me.data.memberId, nickname: me.data.nickname, role: me.data.role, kind: session.accountUserId ? 'account' : 'guest', session } : undefined
 if (!groupId) return <GlobalBell />
 return party ? <PartyBell key={party.groupId} party={party} /> : <Link className="icon-button header-bell" aria-label="알림함" to={groupId ? '/groups/' + groupId + '/notifications' : '/notifications'} replace={isAndroidStandalonePwa() && location.pathname === '/groups/' + groupId + '/notifications'} state={location.pathname === '/groups/' + groupId + '/notifications' ? location.state : {partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><Bell size={22} /></Link>
}

function GlobalBell() {
 const mobile = useMobile(), navigate = useNavigate(), anchor = useRef<HTMLButtonElement>(null), location = useLocation()
 const [open, setOpen] = useState(false)
 return <><button className="icon-button header-bell" ref={anchor} aria-label="알림함" aria-haspopup={mobile ? undefined : 'dialog'} aria-expanded={open} onClick={() => { if (mobile) {
    if (!isAndroidStandalonePwa()) navigate('/notifications')
    else if (location.pathname !== '/notifications') {
      if (canPopPwaDetail(location, '/notifications')) navigate(-1)
      else navigate('/notifications', {state:{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}})
    }
  } else setOpen(v => !v) }}><Bell size={22} /></button>
 {open && <AdaptivePanel title="최근 알림" anchor={anchor.current} onClose={() => setOpen(false)}><div className="inbox-popover-scroll"><RecentParties onNavigate={() => setOpen(false)} /></div><Link className="button inbox-full-link" to="/notifications" onClick={() => setOpen(false)}>전체 알림함 보기</Link><Link className="inbox-settings-link" to="/notification-settings" onClick={() => setOpen(false)}>알림 설정</Link></AdaptivePanel>}</>
}
function RecentParties({ onNavigate }: { onNavigate: () => void }) {
 const list = usePartyList()
 return <>{list.waiting && <Loading />}{list.error && <Feedback error={list.error} retry={list.retry} />}{!list.waiting && !list.error && !list.parties.length && <div className="inbox-empty">참여한 파티가 없어요</div>}{list.parties.map(p => <section key={p.groupId}><h3>{p.name}</h3><NotificationList party={p} compact onNavigate={onNavigate} /></section>)}</>
}
