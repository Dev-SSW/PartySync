import { useAuth } from '../member/Auth'
import { useAccount } from '../account/AccountAuth'
import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, Bell, ChevronRight, Gamepad2, ShieldCheck, Smartphone } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { Feedback, Loading } from '../../components/Feedback'
import { InstallHint } from '../../components/InstallHint'
import { usePartyList, type Party } from '../party/usePartyList'
import { usePartyEntry } from '../party/usePartyEntry'
import { PartyNotificationControl, PartyNotifications } from '../pwa/PartyNotifications'
import './notificationSettings.css'

/** Navigation delegates entry validation and all subscription mutations to the existing flows. */
export function NotificationSettings({ groupId, memberId }: { groupId?: number; memberId?: number }) {
  const { sessions } = useAuth(), account = useAccount()
  const list = usePartyList({ guestGroupId: groupId }), enter = usePartyEntry(), navigate = useNavigate()
  const open = useMutation({ mutationFn: (party: Party) => enter(party), onSuccess: id => navigate('/groups/' + id + '/notification-settings') })
  return <section className="page notification-settings-page">
    <Link className="back-link" to={groupId ? '/groups/' + groupId + '/notifications' : '/notifications'}><ArrowLeft size={16} />알림함으로 돌아가기</Link>
    <h1><Bell size={28} />알림 설정</h1><p className="muted settings-intro">이 기기에서 받을 파티별 알림과 조용한 시간을 관리하세요.</p>
    <div className="notification-settings-grid"><section className="card settings-parties"><h2><Bell size={21} />파티별 푸시 알림</h2><p className="muted small-text">모임 모집과 일정 변경, 게시판 활동을 이 기기로 알려드립니다.<br />알림 종류별 수신 여부와 조용한 시간을 설정할 수 있습니다.</p>
      {list.waiting && <Loading />}{list.error && <Feedback error={list.error} retry={list.retry} />}{open.error && <Feedback error={open.error} />}
      {!list.waiting && !list.error && !list.parties.length && <div className="inbox-empty"><p>참여한 파티가 없어요.</p><Link className="button" to="/account/groups">내 파티 확인</Link></div>}
      <ul className="settings-party-list">{list.parties.map(party => {
        const session = sessions.find(value => value.groupId === party.groupId && (party.kind === 'guest' ? !value.accountUserId : value.accountUserId === account.account?.user.userId) && (!value.expiresAt || Date.parse(value.expiresAt) > Date.now()))
        return <li key={party.groupId} className={party.groupId === groupId ? 'settings-party active' : 'settings-party'}><div className="settings-party-heading"><span className="settings-party-icon"><Gamepad2 size={23} /></span><div><strong>{party.name}</strong><span className="muted small-text">{party.nickname} · {party.kind === 'guest' ? '이 브라우저의 비회원' : '계정에 연결한 파티'}</span></div>{party.groupId !== groupId && <button className="button small" disabled={open.isPending} onClick={() => open.mutate(party)} aria-label={party.name + ' 알림 설정'}>설정<ChevronRight size={14} /></button>}</div>
        {party.groupId === groupId && memberId ? <PartyNotifications key={memberId} memberId={memberId} promptFirstVisit={false} /> : !groupId && session ? <PartyNotificationControl key={session.revision} session={session} cacheKey={['group', party.groupId, session.revision]} memberId={party.memberId} promptFirstVisit={false} /> : null}
      </li>})}</ul>
      {!groupId && !!list.parties.length && <p className="muted small-text">인증이 필요한 파티는 설정을 눌러 입장한 뒤 알림을 켜거나 끌 수 있어요.</p>}
    </section><aside className="settings-guidance"><section className="card"><h2><Bell size={21} />앱 내 알림</h2><p>새 댓글과 공지, 일정 변경 이력은<br />푸시 수신 여부와 관계없이 알림함에 보관됩니다.</p><Link to={groupId ? '/groups/' + groupId + '/notifications' : '/notifications'} className="board-text-link">알림함 보기</Link></section>
      <section className="card"><h2><ShieldCheck size={21} />기기 알림 권한</h2><p>브라우저에서 알림을 차단했다면<br />기기의 앱·브라우저 설정에서 허용해 주세요.</p></section>
      <section className="card settings-install"><h2><Smartphone size={21} />앱 설치 안내</h2><p>설치가 필요한 환경에서는 홈 화면에 추가한 뒤<br />PartySync 아이콘으로 실행해 주세요.</p><InstallHint path={groupId ? '/groups/' + groupId : '/'} /></section>
    </aside></div>
  </section>
}
