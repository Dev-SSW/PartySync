import { act, render, waitFor } from '@testing-library/react'
import { createBrowserRouter, createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard, useUnsaved } from '../hooks/useUnsaved'
import { prepareAndroidPartyHistory } from '../features/pwa/navigation'

const page = (text: string) => <p>{text}</p>
function Draft(){useUnsaved(true);return page('작성 중인 게시글')}
const routes = [{
  element: <><UnsavedNavigationGuard /><Outlet /></>,
  children: [
    { path: '/', element: page('홈') },
    { path: '/account/groups', element: page('내 파티') },
    { path: '/account', element: page('내 계정') },
    { path: '/admin', element: page('관리자') },
    { path: '/admin/tickets', element: page('문의 관리') },
    { path: '/admin/members', element: page('회원 관리') },
    { path: '/admin/appeals', element: page('이의제기') },
    { path: '/service-info', element: page('서비스 정보') },
    { path: '/legal/:kind', element: page('약관') },
    { path: '/support', element: page('문의·신고') },
    { path: '/support/:id', element: page('문의 상세') },
    { path: '/notifications', element: page('알림함') },
    { path: '/notification-settings', element: page('알림 설정') },
    { path: '/groups/2', element: page('다른 파티 캘린더') },
    { path: '/groups/1', element: page('캘린더') },
    { path: '/groups/1/posts', element: page('게시판') },
    { path: '/groups/1/posts/:postId', element: page('게시글 상세') },
    { path: '/groups/1/schedule/weekly', element: page('일정 설정') },
    { path: '/groups/1/lounge', element: page('라운지') },
    { path: '/groups/1/manage', element: page('파티 관리') },
    { path: '/groups/1/members', element: page('멤버 관리') },
    { path: '/groups/1/posts/new', element: <Draft/> },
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

it('브라우저에서 초안 이탈 취소는 전체 계층을 유지하고 승인 후 동급 메뉴만 남긴다',async()=>{
  mockDevice()
  const before=window.location.pathname+window.location.search
  window.history.replaceState({idx:0,usr:null,key:'default'},'', '/groups/1/posts/new')
  prepareAndroidPartyHistory()
  const router=createBrowserRouter(routes)
  const view=render(<RouterProvider router={router}/>)
  try{
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
    await act(async()=>{await router.navigate('/groups/1/manage')})
    await waitFor(()=>expect(confirm).toHaveBeenCalledTimes(1))
    expect(router.state.location.pathname).toBe('/groups/1/posts/new')
    expect(window.history.state?.idx).toBe(2)
    confirm.mockReturnValue(true)
    await act(async()=>{await router.navigate('/groups/1/manage')})
    await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/manage'))
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(window.history.state?.idx).toBe(1)
    await act(async()=>{await router.navigate(-1)})
    await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1'))
    expect(window.history.state?.idx).toBe(0)
  }finally{view.unmount();router.dispose();window.history.replaceState(null,'',before)}
})
it('홈에서 내 파티로 이동한 뒤 파티에 입장해도 캘린더 이전에 다른 메뉴를 남기지 않는다',async()=>{
  mockDevice()
  const before=window.location.pathname+window.location.search
  window.history.replaceState({idx:0,usr:null,key:'default'},'', '/')
  const router=createBrowserRouter(routes)
  const view=render(<RouterProvider router={router}/>)
  try{
    await act(async()=>{await router.navigate('/account/groups')})
    await waitFor(()=>expect(router.state.location.pathname).toBe('/account/groups'))
    await act(async()=>{await router.navigate('/groups/1/manage')})
    await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/1/manage'))
    expect(window.history.state?.idx).toBe(1)
    await act(async()=>{await router.navigate('/groups/1/manage')})
    expect(window.history.state?.partySyncHierarchy?.paths).toEqual(['/groups/1','/groups/1/manage'])
    await act(async()=>{await router.navigate('/groups/2')})
    await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/2'))
    expect(window.history.state?.idx).toBe(0)
  }finally{view.unmount();router.dispose();window.history.replaceState(null,'',before)}
})

it('전역 메뉴를 반복 이용해도 파티 캘린더와 현재 화면의 계층만 남긴다',async()=>{
  mockDevice()
  const before=window.location.pathname+window.location.search
  window.history.replaceState({idx:0,usr:null,key:'default'},'', '/groups/1/posts?page=2')
  prepareAndroidPartyHistory()
  const router=createBrowserRouter(routes)
  const view=render(<RouterProvider router={router}/>)
  const go=async(path:string,idx:number)=>{
    await act(async()=>{await router.navigate(path)})
    await waitFor(()=>{expect(router.state.location.pathname+router.state.location.search).toBe(path);expect(window.history.state?.idx).toBe(idx)})
  }
  const back=async(path:string,idx:number)=>{
    await act(async()=>{await router.navigate(-1)})
    await waitFor(()=>{expect(router.state.location.pathname+router.state.location.search).toBe(path);expect(window.history.state?.idx).toBe(idx)})
  }
  try{
    await go('/account',1)
    await go('/account/groups',1)
    await go('/admin/tickets',2)
    await go('/admin/appeals',3)
    await back('/admin/members',2)
    await back('/admin',1)
    await go('/legal/privacy?groupId=1',2)
    await go('/legal/terms?groupId=1',2)
    await back('/service-info?groupId=1',1)
    await go('/support/12?groupId=1',2)
    await back('/support?groupId=1',1)
    await go('/notification-settings',2)
    await back('/notifications',1)
    await back('/groups/1',0)
  }finally{view.unmount();router.dispose();window.history.replaceState(null,'',before)}
})
