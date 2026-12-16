import { PushDisplaySettings } from '../pwa/PushDisplaySettings'
import { useMobile } from '../../hooks/useMobile'
import { useMutation } from '@tanstack/react-query'
import { ArrowLeft, Bell, ChevronDown, ChevronRight, Gamepad2, ShieldCheck, Smartphone } from 'lucide-react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { pwaDetailOrigin } from '../pwa/navigation'
import { usePwaParentLink } from '../pwa/usePwaParentLink'
import { Feedback, Loading } from '../../components/Feedback'
import { InstallHint } from '../../components/InstallHint'
import { usePartyList, type Party } from '../party/usePartyList'
import { usePartyEntry } from '../party/usePartyEntry'
import { PartyNotifications } from '../pwa/PartyNotifications'
import './notificationSettings.css'

function GuidanceContent({groupId}:{groupId?:number}){
 const parent = usePwaParentLink(groupId ? '/groups/'+groupId+'/notifications' : '/notifications')
 return <>
  <section className="card"><h2><Bell size={21}/>앱 내 알림</h2>
    <p>댓글·공지·일정 변경은 푸시 수신 여부와 관계없이 알림함에 보관됩니다.</p>
    <Link {...parent} className="board-text-link">알림함 보기</Link>
  </section>
  <section className="card"><h2><ShieldCheck size={21}/>기기 알림 권한</h2>
    <p>브라우저에서 알림을 차단했다면 기기의 앱·브라우저 설정에서 허용해 주세요.</p>
  </section>
  <section className="card settings-install"><h2><Smartphone size={21}/>앱 설치 안내</h2>
    <p>설치가 필요한 환경에서는 홈 화면에 추가한 뒤 PartySync 아이콘으로 실행해 주세요.</p>
    <InstallHint path={groupId ? '/groups/'+groupId : '/'}/>
  </section>
 </>
}

/** Navigation delegates entry validation and all subscription mutations to the existing flows. */
export function NotificationSettings({ groupId, memberId }: { groupId?: number; memberId?: number }) {
  const mobile=useMobile()
  const list = usePartyList({ guestGroupId: groupId }), enter = usePartyEntry(), navigate = useNavigate(), location = useLocation()
  const parent = usePwaParentLink(groupId ? '/groups/' + groupId + '/notifications' : '/notifications', true)
  const open = useMutation({ mutationFn: (party: Party) => enter(party), onSuccess: id => navigate('/groups/' + id + '/notification-settings', {state:{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}) })
  return <section className="page notification-settings-page notification-settings-v2">
    <Link className="back-link" {...parent}><ArrowLeft size={16} />{parent.to.endsWith('/notification-settings') ? '이전 알림 설정으로' : '알림함으로 돌아가기'}</Link>
    <h1><Bell size={28} />알림 설정</h1><p className="muted settings-intro">기기별 알림 표시 방식과 파티별 수신 설정을 관리합니다.</p>
    <div className="notification-settings-grid"><div className="settings-main"><PushDisplaySettings/><section className="card settings-parties"><h2><Bell size={21} />파티별 푸시 알림</h2>
      <p className="muted small-text">수신 여부·모임·일정·게시판 알림·조용한 시간을 파티별로 설정하세요.</p>
      {list.waiting && <Loading />}{list.error && <Feedback error={list.error} retry={list.retry} />}{open.error && <Feedback error={open.error} />}
      {!list.waiting && !list.error && !list.parties.length && <div className="inbox-empty"><p>참여한 파티가 없어요.</p><Link className="button" to="/account/groups">내 파티 확인</Link></div>}
      <ul className="settings-party-list">{list.parties.map(party =>
        <li key={party.groupId} className={party.groupId === groupId ? 'settings-party active' : 'settings-party'}>
          <div className="settings-party-heading"><span className="settings-party-icon"><Gamepad2 size={20}/></span>
            <div><strong>{party.name}</strong><span className="muted small-text">{party.nickname} · {party.groupId===groupId?'선택한 파티':'알림 설정을 열어 확인'}</span></div>
            {party.groupId!==groupId && <button className="button small" disabled={open.isPending}
              onClick={()=>open.mutate(party)} aria-label={party.name+' 알림 설정'}>
              설정<ChevronRight size={14}/>
            </button>}
          </div>
          {party.groupId===groupId&&memberId && <PartyNotifications key={memberId} memberId={memberId} promptFirstVisit={false}/>}
        </li>
      )}</ul>
      {!groupId && !!list.parties.length && <p className="muted small-text">파티를 선택하면 수신 설정으로 이동합니다. 설정 화면을 보는 것만으로 알림 권한을 요청하지 않습니다.</p>}
    </section></div><aside className="settings-guidance">
      {mobile?<details className="settings-v2-mobile-help">
        <summary>알림 기록·기기 권한·앱 설치 안내<ChevronDown size={16} aria-hidden="true"/></summary>
        <div className="settings-v2-help-content"><GuidanceContent groupId={groupId}/></div>
      </details>:<GuidanceContent groupId={groupId}/>}
    </aside></div>
  </section>
}
