import { useRef, useState } from 'react'
import { CalendarDays, ChevronDown, House, MailPlus, Settings, MessageSquare, Music2, Star, UsersRound } from 'lucide-react'
import { Link, Outlet, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useGroupSession } from '../features/member/Auth'
import { useAccount } from '../features/account/AccountAuth'
import { useDefaultParty } from '../features/party/defaultPartyStorage'
import { PartySwitcher } from '../features/party/PartySwitcher'
import { AppUpdateNotice } from '../features/pwa/AppUpdateNotice'
import { Feedback } from '../components/Feedback'
import { PartyChat } from '../features/chat/PartyChat'

export function PartyLayout() {
  const { session, key } = useGroupSession()
  return <PartyFrame key={session!.revision} groupId={session!.groupId} queryKey={key} />
}
function PartyFrame({ groupId, queryKey }: { groupId: number; queryKey: readonly unknown[] }) {
  const { session, me } = useGroupSession(), account = useAccount(), location = useLocation()
  const group = useQuery({ queryKey: [...queryKey, 'details'], queryFn: () => api.group(session!) })
  const defaults = useDefaultParty(account.account?.user.userId, !account.restoring && (!account.account || account.ready))
  const [switching, setSwitching] = useState(false), trigger = useRef<HTMLButtonElement>(null)
  const base = `/groups/${groupId}`
  const params = new URLSearchParams(location.search)
  const legacyCalendar = location.pathname === base && params.get('view') !== 'recruitment' && (params.has('date') || params.has('meetingDate'))
  const calendar = legacyCalendar || location.pathname === base + '/calendar' || location.pathname === base + '/schedule/weekly'
  const boardRecruitment = location.pathname.startsWith(base + '/recruitments/') && (location.state as {fromBoard?:boolean}|null)?.fromBoard === true
  const management = ['/manage', '/members', '/invite', '/settings', '/discord', '/help'].some(path => location.pathname === base + path)
  const links = [
    { to: base, label: '홈', Icon: House, active: !legacyCalendar && !boardRecruitment && (location.pathname === base || location.pathname.startsWith(base + '/recruitments/')) },
    { to: base + '/calendar', label: '캘린더', Icon: CalendarDays, active: calendar },
    { to: base + '/posts', label: '게시판', Icon: MessageSquare, active: boardRecruitment || location.pathname === base + '/posts' || location.pathname.startsWith(base + '/posts/') || location.pathname === base + '/categories' },
    { to: base + '/lounge', label: '라운지', Icon: Music2, active: location.pathname === base + '/lounge' },
    { to: base + '/manage', label: '파티 관리', Icon: UsersRound, active: management },
  ]
  const desktopManagementLinks = [
    { to: base + '/members', label: '멤버 관리', Icon: UsersRound, active: location.pathname === base + '/members' },
    { to: base + '/invite', label: '초대하기', Icon: MailPlus, active: location.pathname === base + '/invite' },
    { to: base + '/settings', label: '파티 설정', Icon: Settings, active: location.pathname === base + '/settings' },
    ...(me.data?.role==='OWNER'?[{to:base+'/discord',label:'Discord 연동',Icon:MessageSquare,active:location.pathname===base+'/discord'}]:[]),
  ]
  const name = group.data?.name || session!.name
  return <div className="party-frame">
    <aside className="party-sidebar"><nav aria-label="파티 메뉴">
      {links.slice(0, 4).map(({to,label,Icon,active}) =>
        <Link key={to} to={to} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''}><Icon size={21} /><span>{label}</span></Link>
      )}
      <section className="party-sidebar-group" aria-labelledby="party-management-heading">
        <h2 id="party-management-heading">파티 관리</h2>
        {desktopManagementLinks.map(({to,label,Icon,active}) =>
          <Link key={to} to={to} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''}><Icon size={21} /><span>{label}</span></Link>
        )}
      </section>
    </nav></aside>
    <div className="party-main">
      <section className="party-context" aria-label="현재 파티 정보">
        <span className="party-icon"><UsersRound size={25} /></span>
        <div className="party-context-copy">
          <button type="button" className="party-name-trigger" ref={trigger} aria-label={`현재 파티 ${name}, 파티 선택`} aria-haspopup="dialog" aria-expanded={switching} onClick={() => setSwitching(value => !value)}>
            <strong>{name}</strong>{defaults.id === groupId && <span className="default-badge"><Star size={12} />기본 파티</span>}<ChevronDown size={17} />
          </button>
          <p tabIndex={0} aria-label="파티 소개">{group.data?.description || '함께할 시간을 맞춰보세요.'}</p>
        </div>
        <PartyChat />
        {group.data && <span className="party-member-count"><UsersRound size={18} />멤버 {group.data.memberCount}명</span>}
      </section>
      {switching && <PartySwitcher groupId={groupId} anchor={trigger.current} onClose={() => setSwitching(false)} />}
      <main id="main-content" tabIndex={-1} className="party-content">
        <AppUpdateNotice />
        {group.error && location.pathname !== base && <Feedback error={group.error} retry={() => void group.refetch()} />}
        <Outlet />
      </main>
    </div>
    <nav className="party-bottom-nav" aria-label="모바일 파티 메뉴">
      {links.map(({to,label,Icon,active}) => <Link key={to} to={to}
        className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}><Icon size={21}/><span>{label}</span></Link>)}
    </nav>
  </div>
}
