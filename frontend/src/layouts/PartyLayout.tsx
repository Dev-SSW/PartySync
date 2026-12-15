import { useRef, useState } from 'react'
import { CalendarDays, ChevronDown, CircleHelp, MailPlus, MessageSquare, Music2, Repeat2, Settings, Star, UsersRound } from 'lucide-react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { isAndroidStandalonePwa, planAndroidPwaTab } from '../features/pwa/navigation'
import { hasPendingUnsavedDrafts } from '../hooks/useUnsaved'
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
  return <PartyFrame key={session!.groupId} groupId={session!.groupId} queryKey={key} />
}
function PartyFrame({ groupId, queryKey }: { groupId: number; queryKey: readonly unknown[] }) {
  const { session } = useGroupSession(), account = useAccount(), location = useLocation(), navigate = useNavigate()
  const group = useQuery({ queryKey: [...queryKey, 'details'], queryFn: () => api.group(session!) })
  const defaults = useDefaultParty(account.account?.user.userId, !account.restoring && (!account.account || account.ready))
  const [switching, setSwitching] = useState(false), trigger = useRef<HTMLButtonElement>(null)
  const base = `/groups/${groupId}`
  const links = [
    { to: base, label: '캘린더', icon: CalendarDays, end: true },
    { to: base + '/schedule/weekly', label: '일정 설정', icon: Repeat2 },
    { to: base + '/posts', label: '게시판', icon: MessageSquare },
    { to: base + '/lounge', label: '파티 라운지', icon: Music2 },
    { to: base + '/members', label: '멤버 관리', icon: UsersRound },
    { to: base + '/invite', label: '초대하기', icon: MailPlus },
    { to: base + '/settings', label: '파티 설정', icon: Settings },
    { to: base + '/help', label: '도움말', icon: CircleHelp },
  ]
  const management = ['/manage', '/members', '/invite', '/settings', '/help'].some(path => location.pathname === base + path)
  const name = group.data?.name || session!.name
  return <div className="party-frame">
    <aside className="party-sidebar"><nav aria-label="파티 메뉴">{links.map(({ to, label, icon: Icon, end }) => {
      const active = location.pathname === to || (!end && location.pathname.startsWith(to + '/')) || (label === '게시판' && location.pathname === base + '/categories')
      return <Link key={to} to={to} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''}><Icon size={21} /><span>{label}</span></Link>
    })}</nav></aside>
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
      {([
        { to: base, label: '캘린더', Icon: CalendarDays, active: location.pathname === base },
        { to: base + '/schedule/weekly', label: '일정 설정', Icon: Repeat2, active: location.pathname === base + '/schedule/weekly' },
        { to: base + '/posts', label: '게시판', Icon: MessageSquare,
          active: location.pathname.startsWith(base + '/posts') || location.pathname === base + '/categories' },
        { to: base + '/lounge', label: '라운지', Icon: Music2, active: location.pathname === base + '/lounge' },
        { to: base + '/manage', label: '파티 관리', Icon: UsersRound, active: management },
      ]).map(({to,label,Icon,active}) => <Link key={to} to={to}
        className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}
        onClick={event => {
          // Evaluate history.idx at click time, not before React Router finishes
          // writing its browser history entry on the preceding navigation.
          // Standard browser, iOS, modified-click and context-menu behavior stays intact.
          if (!isAndroidStandalonePwa() || event.defaultPrevented || event.button !== 0 ||
              event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          const action = planAndroidPwaTab(groupId, location, to)
          event.preventDefault()
          if (action.back) navigate(-1)
          else if (action.collapseDetail && !hasPendingUnsavedDrafts()) {
            // Data-router navigate(-1) resolves after the parent list is restored.
            // Discard that list when switching tabs, but keep the calendar anchor.
            void Promise.resolve(navigate(-1)).then(() =>
              navigate(to, { replace: action.replace, state: action.state }))
          } else navigate(to, { replace: action.replace, state: action.state })
        }}><Icon size={21}/><span>{label}</span></Link>)}
    </nav>
  </div>
}
