import { Outlet, useLocation, useMatches } from 'react-router-dom'
import { AppHeader } from './AppHeader'
import { useQuery } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAuth } from '../features/member/Auth'
import { InstallHint } from '../components/InstallHint'
import { AppUpdateNotice } from '../features/pwa/AppUpdateNotice'
export function Layout() {
  const location = useLocation()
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
      {party ? <Outlet /> : <><main className="shell global-content" id="main-content" tabIndex={-1}>
        <AppUpdateNotice />
        <Outlet />
        {location.pathname !== '/notification-settings' && <div className="layout-install-guide"><InstallHint path={location.pathname} returnTo={new URLSearchParams(location.search).get('returnTo')} /></div>}
      </main>
      <footer className="shell footer">
        <span>PartySync</span>
        <span>
          같이 플레이할 시간, 더 쉽게. <span className="timezone">Asia/Seoul · KST</span>
        </span>
      </footer>
      </>}
    </>
  )
}
