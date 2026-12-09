import { Link, Outlet, useLocation, useMatches } from 'react-router-dom'
import { supportGroupQuery } from '../features/support/supportContext'
import { AppHeader } from './AppHeader'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAuth } from '../features/member/Auth'
import { AppUpdateNotice } from '../features/pwa/AppUpdateNotice'
import { AccountRestrictionGate } from '../pages/AdminModeration'
export function Layout() {
  const matches = useMatches()
  const location = useLocation()
  const party = matches.some(match => (match.handle as { party?: boolean } | undefined)?.party)
  const groupId = party ? Number(matches.at(-1)?.params.groupId) : undefined
  const { sessions } = useAuth()
  const session = sessions.find(session => session.groupId === groupId)
  const me = useQuery({ queryKey: session && party ? ['group', groupId, session.revision, 'me'] : ['absent-header-session'],
    queryFn: () => api.me(session!), enabled: !!session && party, staleTime: 30000 })
  const nickname = me.data?.groupId === groupId ? me.data?.nickname : undefined
  const supportArea = location.pathname === '/service-info' || location.pathname === '/help' ||
    location.pathname.startsWith('/legal/') || location.pathname === '/support' ||
    location.pathname.startsWith('/support/')
  const partyQuery = party && groupId !== undefined && Number.isSafeInteger(groupId) && groupId > 0
    ? `?groupId=${groupId}` : supportArea ? supportGroupQuery(location.search) : ''
  return (
    <>
      <AppHeader nickname={nickname} groupId={groupId} />
      {party ? <AccountRestrictionGate><Outlet /></AccountRestrictionGate> : <main className="shell global-content" id="main-content" tabIndex={-1}>
        <AppUpdateNotice />
        <AccountRestrictionGate><Outlet /></AccountRestrictionGate>
      </main>}
      <footer className={party ? "shell footer party-service-footer" : "shell footer"}>
        <span>PartySync</span>
        <span>
          같이 플레이할 시간, 더 쉽게. <span className="timezone">Asia/Seoul · KST</span>
        </span>
        <nav className="service-footer-links" aria-label="서비스 안내"><Link to={'/service-info'+partyQuery}>서비스 정보</Link><Link to={'/legal/terms'+partyQuery}>이용약관</Link><Link to={'/legal/privacy'+partyQuery}>개인정보 처리방침</Link><Link to={'/legal/community'+partyQuery}>운영정책</Link><Link to={'/support'+partyQuery}>문의·신고</Link></nav>
      </footer>
    </>
  )
}
