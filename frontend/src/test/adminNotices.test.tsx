import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { AdminEntry } from '../pages/ServiceDesk'

const identity = vi.hoisted(() => ({ userId: 1 }))
vi.mock('../features/account/AccountAuth', () => ({
  useAccount: () => ({
    ready: true,
    restoring: false,
    account: { user: { userId: identity.userId, loginId: 'operator' }, revision: `admin-${identity.userId}` },
    credentials: { account: true, token: 'u_' + (identity.userId === 1 ? 'A' : 'B').repeat(43) },
  }),
}))

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status })
const page = (content: unknown[], index = 0, total = content.length) =>
  ({ content, page: index, size: 50, totalElements: total, hasNext: (index+1)*50<total })

afterEach(() => { identity.userId = 1 })

it('관리자 계정 전환 뒤 이전 계정의 공지 조회 캐시를 표시하지 않는다', async () => {
  let respond!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { respond = resolve })
  const notice = { id: 7, content: '본문', published: false, createdAt: '2026-12-14T08:00:00Z' }
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/service/admin/me')) return json({ isAdmin: true })
    const token = (init.headers as Record<string, string>).Authorization
    if (token === 'Bearer u_' + 'A'.repeat(43)) return json(page([{ ...notice, title: '이전 계정 조회 결과' }]))
    return delayed
  })
  vi.stubGlobal('fetch', fetchMock)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } })
  const view = () => <QueryClientProvider client={client}><MemoryRouter><AdminEntry tab="notices" /></MemoryRouter></QueryClientProvider>
  const { rerender } = render(view())
  await screen.findByText('이전 계정 조회 결과')
  identity.userId = 2
  rerender(view())
  await waitFor(() => expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/service/admin/me'))).toHaveLength(2))
  await screen.findByRole('heading', { name: '서비스 공지 작성' })
  expect(screen.queryByText('이전 계정 조회 결과')).not.toBeInTheDocument()
  respond(json(page([{ ...notice, title: '현재 계정 조회 결과' }])))
  await screen.findByText('현재 계정 조회 결과')
})

it('서비스 공지는 작성·수정·공개 변경·삭제가 가능하고 삭제 전 확인을 거친다', async () => {
  let notices = [{
    id: 7, title: '기존 공지', content: '비공개 초안', published: false,
    createdAt: '2026-12-14T08:00:00Z',
  }]
  const fetchMock = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method || 'GET'
    if (url.endsWith('/service/admin/me')) return json({ isAdmin: true })
    if (url.includes('/service/admin/notices/page?')) return json(page(notices))
    if (url.endsWith('/service/admin/notices')) {
      if (method === 'GET') return json(notices)
      if (method === 'POST') {
        const body = JSON.parse(String(init.body))
        const item = { id: 8, ...body, createdAt: '2026-12-14T09:00:00Z' }
        notices = [item, ...notices]
        return json(item, 201)
      }
    }
    if (url.endsWith('/service/admin/notices/7')) {
      if (method === 'PATCH') {
        const body = JSON.parse(String(init.body))
        notices = notices.map(n => n.id === 7 ? { ...n, ...body } : n)
        return json(notices.find(n => n.id === 7))
      }
      if (method === 'DELETE') {
        notices = notices.filter(n => n.id !== 7)
        return new Response(null, { status: 204 })
      }
    }
    throw new Error('Unexpected request: ' + method + ' ' + url)
  })
  vi.stubGlobal('fetch', fetchMock)
  vi.stubGlobal('matchMedia', () => ({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
  const router = createMemoryRouter(
    [{ path: '/admin/notices', element: <AdminEntry tab="notices" /> }],
    { initialEntries: ['/admin/notices'] },
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)

  expect(await screen.findByText('기존 공지')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '수정' }))
  expect(screen.getByRole('heading', { name: '서비스 공지 수정' })).toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: '제목' })).toHaveValue('기존 공지')
  await userEvent.clear(screen.getByRole('textbox', { name: '제목' }))
  await userEvent.type(screen.getByRole('textbox', { name: '제목' }), '수정한 공지')
  await userEvent.click(screen.getByRole('checkbox', { name: '저장 후 즉시 공개' }))
  expect(screen.getByText(/공개 상태로 저장하면/)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '변경사항 저장' }))
  expect(await screen.findByText('수정한 공지')).toBeInTheDocument()
  await waitFor(() => expect(fetchMock.mock.calls.some(([url, init]) =>
    url.endsWith('/service/admin/notices/7') && init?.method === 'PATCH'
    && JSON.parse(String(init.body)).published === true)).toBe(true))

  await userEvent.click(screen.getByRole('button', { name: '삭제' }))
  const dialog = screen.getByRole('dialog', { name: '서비스 공지 삭제' })
  expect(dialog).toBeInTheDocument()
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
  await userEvent.click(screen.getByRole('button', { name: '공지 삭제' }))
  await waitFor(() => expect(screen.getByText('등록된 공지가 없습니다.')).toBeInTheDocument())
  expect(fetchMock.mock.calls.some(([url, init]) =>
    url.endsWith('/service/admin/notices/7') && init?.method === 'DELETE')).toBe(true)

  await userEvent.type(screen.getByRole('textbox', { name: '제목' }), '새 공지')
  await userEvent.type(screen.getByRole('textbox', { name: '내용' }), '고객지원에 게시할 내용입니다.')
  await userEvent.click(screen.getByRole('button', { name: '공지 저장' }))
  expect(await screen.findByText('새 공지')).toBeInTheDocument()
  expect(fetchMock.mock.calls.some(([url, init]) =>
    url.endsWith('/service/admin/notices') && init?.method === 'POST')).toBe(true)
})
