import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../App'
import { AuthProvider } from '../features/member/Auth'
import { writeSessions } from '../features/member/storage'
import type { NotificationItem } from '../features/notifications/Inbox'
const token = 'G'.repeat(43)
const initial: NotificationItem[] = ['SCHEDULE', 'COMMENT', 'NOTICE'].map((type, i) => ({ notificationId: i + 1, groupId: 1, type: type as NotificationItem['type'], title: ['일정 변경', '새 댓글', '새 공지'][i], body: '안전한 표시 <script>alert(1)</script>', targetId: type === 'SCHEDULE' ? null : 20, commentId: type === 'COMMENT' ? 30 : null, targetDate: type === 'SCHEDULE' ? '2026-12-10' : null, createdAt: '2026-12-04T01:00:00Z', readAt: null }))
function setup({ mobile = false, empty = false, fail = false, failRead = false, missingTarget = false, many = false, deny = false, deleted = false, secondParty = false, path = '/groups/1/help' } = {}) {
 vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
 writeSessions([{ groupId: 1, token, name: '테스트 파티', revision: 'one' }, ...(secondParty ? [{ groupId: 2, token: 'H'.repeat(43), name: '다른 파티', revision: 'two' }] : [])])
 let rows = empty ? [] : many
  ? Array.from({length:21},(_,i)=>({...initial[0],notificationId:i+1,title:'일정 알림 '+(i+1)}))
  : structuredClone(initial), failing = fail
 const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
  const p = new URL(url, 'https://test.invalid').pathname
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  if (p === '/api/auth/refresh') return json({}, 401)
  const groupId = (init.headers as Record<string, string>)?.Authorization === 'Bearer ' + 'H'.repeat(43) ? 2 : 1
  if (p === '/api/members/me') return json({ groupId, memberId: groupId * 10, nickname: '테스트', role: 'OWNER' })
  if (p === '/api/members/me/notifications/unread-count') return json({ count: rows.filter(r => !r.readAt).length })
  if (p === '/api/members/me/notifications') {
    if (failing) return json({}, 503)
    const params=new URL(url,'https://test.invalid').searchParams
    const page=Number(params.get('page')||0),size=Number(params.get('size')||20)
    const filtered=params.get('unreadOnly')==='true'?rows.filter(row=>!row.readAt):rows
    return json({content:filtered.slice(page*size,(page+1)*size).map(r=>({...r,groupId})),
      page,size,totalElements:filtered.length,hasNext:(page+1)*size<filtered.length})
  }
  if (p.endsWith('/read-all')) rows = rows.map(r => ({ ...r, readAt: '2026-12-04T02:00:00Z' }))
  if (failRead && /notifications\/\d+\/read$/.test(p)) return json({code:'SERVICE_UNAVAILABLE'},503)
  if (missingTarget && /notifications\/\d+\/read$/.test(p)) return json({code:'NOTIFICATION_NOT_FOUND'},404)
  if (/notifications\/\d+\/read$/.test(p)) rows = rows.map(r => r.notificationId === Number(p.split('/').at(-2)) ? { ...r, readAt: '2026-12-04T02:00:00Z' } : r)
  if (init.method === 'PATCH') return new Response(null, { status: 204 })
  if (p === '/api/groups/1/posts/20') return deleted ? json({}, 404) : json({ postId: 20, groupId: 1, categoryId: 1, categoryName: '일반', authorId: 10, authorNickname: '테스트', title: '대상 게시글', content: '본문', contentFormat: 'PLAIN', pinned: false, createdAt: '2026-12-04T01:00:00', updatedAt: '2026-12-04T01:00:00' })
  if (p.endsWith('/comments')) return json({ content: [], hasNext: false, totalElements: 0, nextAfter: 0 })
  if (p.endsWith('/members')) return json([{ memberId: 10, nickname: '테스트', role: 'OWNER', joinedAt: '' }])
  if (p.includes('availability')) return json({ groupId: 1, days: [] })
  if (p.endsWith('/categories')) return json([])
  if (p.endsWith('/push/preferences')) return json([])
  if (p.includes('/push/')) return json({ enabled: false })
  return json({ groupId: 1, name: '테스트 파티', memberCount: 1 })
 })
 vi.stubGlobal('fetch', fetch)
 const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 }, mutations: { retry: false } } })
 const router = createMemoryRouter(routes, { initialEntries: [path] })
 render(<QueryClientProvider client={client}><AuthProvider><RouterProvider router={router} /></AuthProvider></QueryClientProvider>)
 return { router, fetch, retry: () => { failing = false }, revoke: () => { if (deny) fetch.mockImplementation(async () => new Response('{}', { status: 403 })) },
  expire: async (remaining: number) => { rows = rows.slice(0, remaining); await client.invalidateQueries({ predicate: query => query.queryKey.includes('inbox') }) },
 }
}
describe('인앱 알림함', () => {
 it('PC 최근 알림·유형·개수·전체 링크', async () => {
  setup(); await userEvent.click(await screen.findByRole('button', { name: '알림함' }))
  const panel = await screen.findByRole('dialog', { name: '최근 알림' })
  expect(await within(panel).findByText('새 댓글')).toBeInTheDocument()
  expect(within(panel).getByText('새 공지')).toBeInTheDocument()
  expect(screen.getByLabelText('읽지 않은 알림 3개')).toBeInTheDocument()
  await userEvent.click(within(panel).getByRole('button', { name: '모두 읽음' }))
  await waitFor(() => expect(within(panel).getByRole('button', { name: '모두 읽음' })).toBeDisabled())
  await userEvent.click(within(panel).getByRole('link', { name: '전체 알림함 보기' }))
  await screen.findByRole('heading', { name: '알림함' })
 })
 it('모바일 종은 먼저 최근 알림 시트를 열고 전체 링크로 이동', async () => {
  const { router } = setup({ mobile: true }); await userEvent.click(await screen.findByRole('button', { name: '알림함' }))
  const panel = await screen.findByRole('dialog', { name: '최근 알림' })
  expect(router.state.location.pathname).toBe('/groups/1/help')
  await userEvent.click(within(panel).getByRole('link', { name: '전체 알림함 보기' }))
  await screen.findByRole('heading', { name: '알림함' }); expect(router.state.location.pathname).toBe('/groups/1/notifications')
  expect(screen.queryByRole('dialog', { name: '최근 알림' })).not.toBeInTheDocument()
 })
 it('개별 읽음과 모두 읽음은 목록을 유지하며 개수를 갱신', async () => {
  setup({ path: '/groups/1/notifications' })
  const buttons = await screen.findAllByRole('button', { name: '읽음 처리' })
  await userEvent.click(buttons[0]); await waitFor(() => expect(screen.getAllByRole('button', { name: '읽음 처리' })).toHaveLength(2))
  await userEvent.click(screen.getByRole('button', { name: '모두 읽음' }))
  await waitFor(() => expect(screen.queryByRole('button', { name: '읽음 처리' })).not.toBeInTheDocument())
  expect(screen.getByText('새 댓글')).toBeInTheDocument()
 })
 it('미읽음 탭은 API에 전체 데이터 기준 필터를 요청하고 읽음 후 즉시 목록을 갱신한다', async () => {
  const {fetch}=setup({path:'/groups/1/notifications'})
  await screen.findAllByRole('button',{name:'읽음 처리'})
  await userEvent.click(screen.getByRole('button',{name:'미읽음'}))
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>String(url).includes('unreadOnly=true'))).toBe(true))
  expect(screen.getByRole('button',{name:'미읽음'})).toHaveAttribute('aria-pressed','true')
  expect(screen.getAllByRole('button',{name:'읽음 처리'})).toHaveLength(3)
  await userEvent.click(screen.getAllByRole('button',{name:'읽음 처리'})[0])
  await waitFor(()=>expect(screen.getAllByRole('button',{name:'읽음 처리'})).toHaveLength(2))
  expect(screen.getByText('미읽음 2')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button',{name:'모두 읽음'}))
  expect(await screen.findByText('읽지 않은 알림이 없어요')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button',{name:'전체'}))
  expect(await screen.findByText('새 댓글')).toBeInTheDocument()
  expect(screen.queryByText('읽지 않은 알림이 없어요')).not.toBeInTheDocument()
 })
 it('읽음 요청 실패 시에도 입장 권한이 유효하면 알림의 대상 화면으로 이동한다', async () => {
  const { router, fetch } = setup({ path:'/groups/1/notifications', failRead:true })
  await userEvent.click(await screen.findByRole('button', { name:/새 공지/ }))
  await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/posts/20'))
  expect(fetch.mock.calls.some(([url, options])=>String(url).endsWith('/notifications/3/read')&&options?.method==='PATCH')).toBe(true)
 })
 it('미읽음 필터의 다음 페이지에서도 모두 읽음 후 첫 페이지로 돌아온다', async () => {
  setup({path:'/groups/1/notifications', many:true})
  await screen.findByText('1 페이지 · 21개')
  await userEvent.click(screen.getByRole('button',{name:'미읽음'}))
  await userEvent.click(screen.getByRole('button',{name:'다음'}))
  await screen.findByText('2 페이지 · 21개')
  await userEvent.click(screen.getByRole('button',{name:'모두 읽음'}))
  expect(await screen.findByText('읽지 않은 알림이 없어요')).toBeInTheDocument()
  expect(screen.getByText('1 페이지 · 0개')).toBeInTheDocument()
 })
 it.each([20, 0])('마지막 페이지 알림이 만료되면 첫 페이지를 다시 조회한다 (%i개 남음)', async remaining => {
  const { expire } = setup({ path: '/groups/1/notifications', many: true })
  await screen.findByText('1 페이지 · 21개')
  await userEvent.click(screen.getByRole('button', { name: '다음' }))
  await screen.findByText('2 페이지 · 21개')
  await act(async () => { await expire(remaining) })
  await screen.findByText(`1 페이지 · ${remaining}개`)
  if (remaining) expect(screen.getByText('일정 알림 1')).toBeInTheDocument()
  else expect(screen.getByText('아직 알림이 없어요')).toBeInTheDocument()
 })
 it('열기 직전에 댓글 알림이 사라지면 알림함에서 안전하게 안내한다', async () => {
  const { router } = setup({ path: '/groups/1/notifications', missingTarget: true })
  await userEvent.click(await screen.findByRole('button', { name: /새 댓글/ }))
  expect(await screen.findByText('요청한 정보를 찾을 수 없습니다.')).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/groups/1/notifications')
 })
 it('일정 알림은 날짜가 포함된 캘린더로 이동', async () => {
  const { router } = setup({ path: '/groups/1/notifications' })
  await userEvent.click(await screen.findByRole('button', { name: /일정 변경/ }))
  await waitFor(() => expect(router.state.location.pathname + router.state.location.search).toBe('/groups/1/calendar?date=2026-12-10'))
 })
 it.each(['새 댓글', '새 공지'])('%s 클릭은 입장 검증 뒤 게시글 상세로 이동', async title => {
  const { router, fetch } = setup({ path: '/groups/1/notifications' })
  await userEvent.click(await screen.findByRole('button', { name: new RegExp(title) }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/groups/1/posts/20'))
  expect(fetch.mock.calls.filter(([url]) => url === '/api/members/me').length).toBeGreaterThanOrEqual(2)
 })
 it('삭제된 게시글은 안전한 오류 안내', async () => {
  setup({ path: '/groups/1/notifications', deleted: true })
  await userEvent.click(await screen.findByRole('button', { name: /새 댓글/ }))
  expect(await screen.findByText('요청한 정보를 찾을 수 없습니다.')).toBeInTheDocument()
 })
 it('알림 조회 오류와 재시도', async () => {
  const app = setup({ path: '/groups/1/notifications', fail: true })
  await screen.findByRole('button', { name: '다시 시도' }); app.retry()
  await userEvent.click(screen.getByRole('button', { name: '다시 시도' })); expect(await screen.findByText('새 댓글')).toBeInTheDocument()
 })
 it('빈 상태와 푸시 권한 거절에서도 인앱 알림 사용', async () => {
  vi.stubGlobal('Notification', { permission: 'denied', requestPermission: vi.fn() })
  setup({ path: '/groups/1/notifications', empty: true })
  expect(await screen.findByText('아직 알림이 없어요')).toBeInTheDocument()
  expect(Notification.requestPermission).not.toHaveBeenCalled()
 })
 it('XSS 문자열은 텍스트로 표시', async () => {
  setup({ path: '/groups/1/notifications' }); await screen.findByText('새 댓글')
  expect(document.querySelector('script')).toBeNull()
  expect(screen.getAllByText('안전한 표시 <script>alert(1)</script>')).toHaveLength(3)
 })
 it('다른 파티 알림도 해당 토큰으로 조회하고 입장 검증 뒤 전환', async () => {
  const app = setup({ path: '/notifications', secondParty: true })
  const title = await screen.findByRole('heading', { name: '다른 파티' })
  const section = title.closest('.inbox-section')!
  await userEvent.click(await within(section as HTMLElement).findByRole('button', { name: /일정 변경/ }))
  await waitFor(() => expect(app.router.state.location.pathname).toBe('/groups/2/calendar'))
  expect(app.fetch.mock.calls.some(([url, init]) => url === '/api/members/me' && (init?.headers as Record<string,string>)?.Authorization === 'Bearer ' + 'H'.repeat(43))).toBe(true)
 })
 it('입장 검증에서 권한 상실하면 이동과 읽음을 차단', async () => {
  const app = setup({ path: '/groups/1/notifications', deny: true })
  const button = await screen.findByRole('button', { name: /새 댓글/ }); app.revoke(); await userEvent.click(button)
  await screen.findByRole('alert'); expect(app.router.state.location.pathname).toBe('/groups/1/notifications')
 })
})

it('전역 알림함에서 설정 목록으로 이동하고 파티 설정은 구독 변경 없이 열린다', async () => {
 const { router, fetch } = setup({ path: '/notifications' })
 await screen.findByRole('heading', { name: '알림함', level: 1 })
 await userEvent.click(screen.getByRole('link', { name: '알림 설정' }))
 await screen.findByRole('heading', { name: '파티별 푸시 알림' })
 expect(router.state.location.pathname).toBe('/notification-settings')
 await userEvent.click(await screen.findByRole('button', { name: '테스트 파티 알림 설정' }))
 await waitFor(() => expect(router.state.location.pathname).toBe('/groups/1/notification-settings'))
 await screen.findByRole('region', { name: '파티 푸시 알림' })
 expect(fetch.mock.calls.some(([, init]) => ['PUT','DELETE','PATCH'].includes(init?.method || ''))).toBe(false)
})
it('PC 최근 알림에서 설정으로 바로 이동하며 첫 입장 모달을 중복 표시하지 않는다', async () => {
 const { router } = setup()
 await userEvent.click(await screen.findByRole('button', { name: '알림함' }))
 const panel = await screen.findByRole('dialog', { name: '최근 알림' })
 await userEvent.click(within(panel).getByRole('link', { name: '알림 설정' }))
 await waitFor(() => expect(router.state.location.pathname).toBe('/groups/1/notification-settings'))
 await screen.findByRole('heading', { name: '기기 알림 권한' })
 expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('모바일 알림 설정은 파티 안내를 접어 두고 필요할 때 안내와 설정에 접근한다', async () => {
 const {router,fetch}=setup({path:'/notification-settings',mobile:true})
 await screen.findByRole('heading',{name:'파티별 푸시 알림'})
 expect(await screen.findByRole('button',{name:'테스트 파티 알림 설정'})).toBeInTheDocument()
 expect(screen.queryByRole('region',{name:'파티 푸시 알림'})).not.toBeInTheDocument()
 const help=document.querySelector('.settings-v2-mobile-help') as HTMLDetailsElement
 expect(help).toBeInTheDocument()
 expect(help).not.toHaveAttribute('open')
 await userEvent.click(within(help).getByText('알림 기록·기기 권한·앱 설치 안내'))
 expect(help).toHaveAttribute('open')
 expect(within(help).getByRole('heading',{name:'기기 알림 권한'})).toBeInTheDocument()
 await userEvent.click(screen.getByRole('button',{name:'테스트 파티 알림 설정'}))
 await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/notification-settings'))
 expect(fetch.mock.calls.some(([,options])=>['PUT','PATCH','DELETE'].includes(options?.method||''))).toBe(false)
})
