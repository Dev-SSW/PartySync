import { act, render, waitFor } from '@testing-library/react'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'

const page = (text: string) => <p>{text}</p>
const routes = [{
  element: <><UnsavedNavigationGuard /><Outlet /></>,
  children: [
    { path: '/groups/1', element: page('캘린더') },
    { path: '/groups/1/posts', element: page('게시판') },
    { path: '/groups/1/posts/:postId', element: page('게시글 상세') },
    { path: '/groups/1/schedule/weekly', element: page('일정 설정') },
    { path: '/groups/1/lounge', element: page('라운지') },
  ],
}]

function mockDevice(android = true, installed = true) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(android ? 'Android Chrome/144' : 'iPhone Safari')
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: installed && query === '(display-mode: standalone)',
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }))
}
function setup(initialEntries = ['/groups/1', '/groups/1/posts'], initialIndex = 1) {
  window.history.replaceState({ idx: initialIndex }, '')
  const router = createMemoryRouter(routes, { initialEntries, initialIndex })
  render(<RouterProvider router={router} />)
  return router
}
afterEach(() => { window.history.replaceState(null, '') })

it('Android 설치형 PWA에서는 관련 없는 여러 화면 이동을 한 기록에 압축한다', async () => {
  mockDevice()
  const router = setup()
  await act(async () => { await router.navigate('/groups/1/posts/12') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname).toBe('/groups/1/posts')
  await act(async () => { await router.navigate('/groups/1/posts/12') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate('/groups/1/lounge') })
  await waitFor(() => expect(router.state.historyAction).toBe('REPLACE'))
  // An unrelated tab transition compresses its own entry, not the parent list.
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname).toBe('/groups/1/posts')
  await act(async () => { await router.navigate('/groups/1/posts/12') })
  expect(router.state.location.pathname).toBe('/groups/1/posts/12')
  await act(async () => { await router.navigate('/groups/1/schedule/weekly') })
  await waitFor(() => expect(router.state.historyAction).toBe('REPLACE'))
  await act(async () => { await router.navigate('/groups/1/lounge') })
  expect(router.state.location.pathname).toBe('/groups/1/lounge')
  await act(async () => { await router.navigate(-1) })
  await waitFor(() => expect(router.state.location.pathname).toBe('/groups/1/posts'))
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname).toBe('/groups/1')
})
it('Android 설치형 PWA에서 게시판 목록 → 상세 → 목록 → 캘린더 순서를 유지한다', async () => {
  mockDevice()
  const router = setup()
  await act(async () => { await router.navigate('/groups/1/posts/12') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname).toBe('/groups/1/posts')
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname).toBe('/groups/1')
})
it('Android 설치형 PWA에서는 캘린더 모임 모달의 PUSH 이력을 보존해 뒤로가기로 모달만 닫는다', async () => {
  mockDevice()
  const router = setup(['/groups/1', '/groups/1'], 1)
  await act(async () => { await router.navigate('/groups/1?date=2030-01-01&meetingDate=2030-01-01') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname + router.state.location.search).toBe('/groups/1')
})
it('iPhone PWA 및 일반 Android 브라우저는 방문 기록을 그대로 유지한다', async () => {
  mockDevice(false, true)
  const router = setup()
  await act(async () => { await router.navigate('/groups/1/posts/12') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate('/groups/1/lounge') })
  await act(async () => { await router.navigate(-1) })
  expect(router.state.location.pathname).toBe('/groups/1/posts/12')
})
