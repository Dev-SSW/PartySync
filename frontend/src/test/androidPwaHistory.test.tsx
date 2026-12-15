import { act, render, waitFor } from '@testing-library/react'
import { createBrowserRouter, createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { prepareAndroidPartyHistory } from '../features/pwa/navigation'

const page = (text: string) => <p>{text}</p>
const routes = [{
  element: <><UnsavedNavigationGuard /><Outlet /></>,
  children: [
    { path: '/groups/1', element: page('캘린더') },
    { path: '/groups/1/posts', element: page('게시판') },
    { path: '/groups/1/posts/:postId', element: page('게시글 상세') },
    { path: '/groups/1/schedule/weekly', element: page('일정 설정') },
    { path: '/groups/1/lounge', element: page('라운지') },
    { path: '/groups/1/manage', element: page('파티 관리') },
    { path: '/groups/1/members', element: page('멤버 관리') },
    { path: '/groups/1/posts/new', element: page('게시글 작성') },
    { path: '/groups/1/posts/:postId/edit', element: page('게시글 수정') },
    { path: '/groups/1/notifications', element: page('알림함') },
    { path: '/groups/1/notification-settings', element: page('알림 설정') },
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

it('Android 설치형 PWA에서 일반 링크와 알림 이동은 직전 화면을 건너뛰지 않는다', async () => {
  mockDevice()
  const router = setup()
  await act(async () => { await router.navigate('/groups/1/posts/12') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate('/groups/1/lounge') })
  expect(router.state.historyAction).toBe('PUSH')
  await act(async () => { await router.navigate('/groups/1/schedule/weekly') })
  expect(router.state.historyAction).toBe('PUSH')
  for (const path of ['/groups/1/lounge','/groups/1/posts/12','/groups/1/posts','/groups/1']) {
    await act(async () => { await router.navigate(-1) })
    expect(router.state.location.pathname).toBe(path)
  }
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

it('파티 관리와 알림 설정의 실제 상위 페이지를 보존한다', async () => {
  mockDevice()
  const router=setup(['/groups/1','/groups/1/manage'],1)
  await act(async()=>{await router.navigate('/groups/1/members')})
  expect(router.state.historyAction).toBe('PUSH')
  await act(async()=>{await router.navigate(-1)})
  expect(router.state.location.pathname).toBe('/groups/1/manage')
  await act(async()=>{await router.navigate('/groups/1/notifications')})
  await act(async()=>{await router.navigate('/groups/1/notification-settings')})
  expect(router.state.historyAction).toBe('PUSH')
  await act(async()=>{await router.navigate(-1)})
  expect(router.state.location.pathname).toBe('/groups/1/notifications')
})
it('브라우저 history POP에서도 수정 → 상세 → 필터 목록 → 캘린더 순서를 유지한다', async () => {
  mockDevice()
  const before=window.location.pathname+window.location.search
  window.history.replaceState({idx:0,usr:null,key:'default'},'', '/groups/1')
  prepareAndroidPartyHistory()
  const router=createBrowserRouter(routes)
  const view=render(<RouterProvider router={router}/>)
  try {
    for(const path of ['/groups/1/posts?page=2','/groups/1/posts/12','/groups/1/posts/12/edit']){
      await act(async()=>{await router.navigate(path)})
      await waitFor(()=>expect(router.state.location.pathname+router.state.location.search).toBe(path))
      expect(router.state.historyAction).toBe('PUSH')
    }
    for(const path of ['/groups/1/posts/12','/groups/1/posts?page=2','/groups/1']){
      await act(async()=>{await router.navigate(-1)})
      await waitFor(()=>expect(router.state.location.pathname+router.state.location.search).toBe(path))
    }
  } finally {
    view.unmount(); router.dispose()
    window.history.replaceState(null,'',before)
  }
})
