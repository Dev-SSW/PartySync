import { Link, Outlet, useMatches } from 'react-router-dom'
import { AppHeader } from './AppHeader'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAuth } from '../features/member/Auth'
import { AppUpdateNotice } from '../features/pwa/AppUpdateNotice'
import { AccountRestrictionGate } from '../pages/AdminModeration'
export function Layout() {
  const matches = useMatches()
  const party = matches.some(match => (match.handle as { party?: boolean } | undefined)?.party)
  const groupId = party ? Number(matches.at(-1)?.params.groupId) : undefined
  const { sessions } = useAuth()
  const session = sessions.find(session => session.groupId === groupId)
  const me = useQuery({ queryKey: session && party ? ['group', groupId, session.revision, 'me'] : ['absent-header-session'],
    queryFn: () => api.me(session!), enabled: !!session && party, staleTime: 30000 })
  const nickname = me.data?.groupId === groupId ? me.data?.nickname : undefined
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
        <nav className="service-footer-links" aria-label="서비스 안내"><Link to="/service-info">서비스 정보</Link><Link to="/legal/terms">이용약관</Link><Link to="/legal/privacy">개인정보 처리방침</Link><Link to="/legal/community">운영정책</Link><Link to={party && Number.isSafeInteger(groupId) && groupId! > 0 ? `/support?groupId=${groupId}` : "/support"}>문의·신고</Link></nav>
      </footer>
    </>
  )
}
