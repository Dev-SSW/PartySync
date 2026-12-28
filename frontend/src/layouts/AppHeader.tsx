import { useRef, useState } from 'react'
import { Home, ChevronDown, LogOut, UserRound, UsersRound, Settings } from 'lucide-react'
import { useServiceAdminMenu } from '../pages/ServiceDesk'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { useAccount } from '../features/account/AccountAuth'
import { useAuth } from '../features/member/Auth'
import { AdaptivePanel } from '../components/AdaptivePanel'
import { NotificationBell } from '../features/notifications/Inbox'
import { HeaderInstall } from '../components/HeaderInstall'
import { Feedback } from '../components/Feedback'

export function AppHeader({ nickname, groupId }: { nickname?: string; groupId?: number }) {
  const account = useAccount(), { sessions } = useAuth(), navigate = useNavigate()
  const trigger = useRef<HTMLButtonElement>(null)
  const adminMenu = useServiceAdminMenu()
  const location = useLocation()
  const menuScope = `${location.key}:${account.account?.user.userId}:${account.credentials?.generation}`
  const [openedFor, setOpenedFor] = useState<string | null>(null)
  const open = openedFor === menuScope
  if (openedFor !== null && !open) setOpenedFor(null)
  const setOpen = (value: boolean) => setOpenedFor(value ? menuScope : null)
  const authScreen = /^\/(login|register|join|recover)(\/|$)/.test(location.pathname) || location.pathname === '/groups/new'
    || location.pathname === '/account/recovery/welcome' || location.pathname === '/account/recovery/issued'
  const name = nickname || (account.ready ? account.account!.user.loginId : '비회원')
  const logout = useMutation({ mutationFn: () => account.logout(), onSuccess: () => { setOpen(false); navigate('/login') } })
  // Account deletion completion is intentionally signed out and uses the approved minimal header.
  if (location.pathname === '/' && new URLSearchParams(location.search).get('accountDeleted') === '1') {
    return <header className="app-header frame-header"><a className="skip-link" href="#main-content">본문 바로가기</a>
      <div className="header-inner"><Link to="/" className="brand"><span className="brand-icon"><img src="/icons/icon-192.png?v=approved-20261204" alt="" width={36} height={36}/></span>PartySync</Link>
        <Link className="button small" to="/login">로그인</Link></div></header>
  }

  if (authScreen) return <header className="app-header frame-header"><a className="skip-link" href="#main-content">본문 바로가기</a><div className="header-inner"><Link to="/" className="brand"><span className="brand-icon"><img src="/icons/icon-192.png?v=approved-20261204" alt="" width={36} height={36} /></span>PartySync</Link><nav className="header-actions" aria-label="사용자 메뉴"><HeaderInstall /><Link className="icon-button" to="/" aria-label="홈으로 돌아가기"><Home size={22} /></Link></nav></div></header>
  return <header className="app-header frame-header">
    <a className="skip-link" href="#main-content">본문 바로가기</a>
    <div className="header-inner">
      <Link to="/" className="brand"><span className="brand-icon"><img src="/icons/icon-192.png?v=approved-20261204" alt="" width={36} height={36} /></span>PartySync</Link>
      <nav className="header-actions" aria-label="사용자 메뉴">
        {!account.ready && !groupId && !sessions.length && <Link className="button small" to="/login">로그인</Link>}
        <HeaderInstall />
        <NotificationBell groupId={groupId} />
        <button type="button" ref={trigger} className="profile-trigger" aria-label="프로필 메뉴" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="profile-avatar" aria-hidden="true">{name.slice(0, 1)}</span><span className="profile-name">{name}</span><ChevronDown size={16} />
        </button>
      </nav>
    </div>
    {open && <AdaptivePanel title="프로필" anchor={trigger.current} onClose={() => { if (!logout.isPending) setOpen(false) }}>
      <nav className="profile-links" aria-label="프로필">
        <Link to="/account/groups" onClick={() => setOpen(false)}><UsersRound size={19} aria-hidden="true"/><span>내 파티</span></Link>
        <Link to="/account" onClick={() => setOpen(false)}><UserRound size={19} aria-hidden="true"/><span>내 계정</span></Link>
        {adminMenu.data?.isAdmin === true && <Link to="/admin" onClick={() => setOpen(false)}><Settings size={19} aria-hidden="true"/><span>관리자 설정</span></Link>}
        <button type="button" disabled={!account.ready || logout.isPending} onClick={() => logout.mutate()}><LogOut size={19} aria-hidden="true"/><span>{logout.isPending ? '로그아웃 중…' : '로그아웃'}</span></button>
      </nav>
      {!account.ready && <p className="small-text muted panel-note">계정 로그인 상태가 아닙니다. 비회원 참여 정보는 유지됩니다.</p>}
      {logout.error && <Feedback error={logout.error} />}
    </AdaptivePanel>}
  </header>
}
