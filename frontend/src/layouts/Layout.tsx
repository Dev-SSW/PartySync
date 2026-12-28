import { Link, Outlet, useLocation, useMatches, useNavigate } from 'react-router-dom'
import { useEffect } from 'react'
import { supportGroupQuery } from '../features/support/supportContext'
import { AppHeader } from './AppHeader'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { useAuth } from '../features/member/Auth'
import { readSessions } from '../features/member/storage'
import { readAccount } from '../features/account/accountStorage'
import type { Me } from '../types/api'
import { AppUpdateNotice } from '../features/pwa/AppUpdateNotice'
import { AccountRestrictionGate } from '../pages/AdminModeration'
export function Layout() {
  const matches = useMatches()
  const location = useLocation(), navigate = useNavigate()
  const client = useQueryClient()
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return
    const worker = navigator.serviceWorker
    if (typeof worker.addEventListener !== 'function') return
    function ownsScope(scope: unknown) {
      if (typeof scope !== 'string') return false
      const account = readAccount()
      if (scope.startsWith('account:'))
        return !!account && Date.parse(account.expiresAt) > Date.now() && scope === `account:${account.user.userId}`
      return scope.startsWith('guest:') && readSessions().some(session => {
        if (session.accountUserId) return false
        const member = client.getQueryData<Me>(['group', session.groupId, session.revision, 'me'])
        return member && scope === `guest:${member.memberId}`
      })
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; path?: unknown; scope?: unknown } | null
      if (!data) return
      if (data.type === 'partysync:notification-scope') {
        event.ports?.[0]?.postMessage(ownsScope(data.scope) ? 'matching-scope' : 'different-scope')
        return
      }
      if (data.type !== 'partysync:notification-navigation' || typeof data.path !== 'string') return
      if (data.scope !== undefined && !ownsScope(data.scope)) {
        event.ports?.[0]?.postMessage('different-scope')
        return
      }
      // Never let an untrusted message send an existing tab to an external origin.
      if (!data.path.startsWith('/') || data.path.startsWith('//') || data.path.includes('\\')) return
      const destination = new URL(data.path, window.location.origin)
      if (destination.origin !== window.location.origin) return
      // Existing route blockers still protect unsaved edits and one-time recovery codes.
      navigate(data.path)
      event.ports?.[0]?.postMessage('handled')
    }
    worker.addEventListener('message', onMessage)
    return () => worker.removeEventListener('message', onMessage)
  }, [client, navigate])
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
      <UnsavedNavigationGuard />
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
