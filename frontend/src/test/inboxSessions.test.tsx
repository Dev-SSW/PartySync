import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { AuthProvider } from '../features/member/Auth'
import { NotificationList } from '../features/notifications/Inbox'
import { storeAccount } from '../features/account/accountStorage'

it('account inbox refresh reuses its member session until expiry', async () => {
  const expiry = new Date(Date.now() + 600_000).toISOString()
  storeAccount({ token: 'u_' + 'A'.repeat(43), user: { userId: 1, loginId: 'review', createdAt: '2026-12-04T00:00:00' }, revision: 'review', expiresAt: expiry })
  const fetch = vi.fn(async (url: string) => {
    const json = (value: unknown) => new Response(JSON.stringify(value))
    if (url === '/api/account/me') return json({ userId: 1, loginId: 'review' })
    if (url === '/api/account/groups/1/session') return json({ group: { groupId: 1 }, member: { memberId: 10 }, memberAccessToken: 'm_' + 'B'.repeat(43), expiresAt: expiry })
    if (url.startsWith('/api/members/me/notifications')) return json({ content: [], totalElements: 0, hasNext: false, page: 0, size: 20 })
    return new Response('{}', { status: 401 })
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  render(<QueryClientProvider client={client}><AuthProvider><MemoryRouter><NotificationList party={{ groupId: 1, name: 'Review', memberId: 10, nickname: 'Owner', role: 'OWNER', kind: 'account' }} /></MemoryRouter></AuthProvider></QueryClientProvider>)
  await screen.findByText('아직 알림이 없어요')
  for (let i = 0; i < 2; i++) {
    await client.invalidateQueries({ predicate: q => q.queryKey.includes('inbox') })
    await waitFor(() => expect(client.isFetching()).toBe(0))
  }
  expect(fetch.mock.calls.filter(([url]) => url === '/api/account/groups/1/session')).toHaveLength(1)
  client.removeQueries({ queryKey: ['account', 'review', 'inbox-session'] })
  await client.invalidateQueries({ predicate: q => q.queryKey.includes('inbox') })
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(fetch.mock.calls.filter(([url]) => url === '/api/account/groups/1/session')).toHaveLength(2)
})
