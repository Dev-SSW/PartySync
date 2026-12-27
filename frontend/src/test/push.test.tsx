import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PartyNotificationControl, PartyNotifications } from '../features/pwa/PartyNotifications'
import { notificationChoiceKey, reconnectDismissKey } from '../features/pwa/notificationChoice'

const session = { groupId: 1, token: 'A'.repeat(43), revision: 'push-one', name: 'Party' }
vi.mock('../features/member/Auth', () => ({ useGroupSession: () => ({ session, key: ['group', 1, 'push-one'] }) }))
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })

function setup({ granted = true, subscribed = false, browserSubscription = false, configured = true, failSave = false, firstVisit = false, standalone = true, agent = 'Mozilla/5.0 Chrome/144.0.0.0', memberId = 10, choice = null, permission = 'default' }: {
  granted?: boolean; subscribed?: boolean; browserSubscription?: boolean; configured?: boolean; failSave?: boolean; firstVisit?: boolean; standalone?: boolean; agent?: string; memberId?: number; choice?: 'enabled' | 'disabled' | 'later' | null; permission?: 'default' | 'granted' | 'denied'
} = {}) {
  sessionStorage.removeItem(reconnectDismissKey(memberId))
  if (choice) localStorage.setItem(notificationChoiceKey(memberId),choice)
  else if (!firstVisit) localStorage.setItem(notificationChoiceKey(memberId), 'later')
  let savingFails = failSave
  let current: ReturnType<typeof makeSubscription> | null = subscribed || browserSubscription ? makeSubscription() : null
  let active = subscribed
  const categories = new Map<string, boolean>([
    ['SCHEDULE',true],['RECRUITMENT',true],['BOARD_POLL',true],
    ['CHAT',false],['COMMENT',true],['NOTICE',true],
  ])
  const subscribe = vi.fn().mockImplementation(async () => { current = makeSubscription(); return current })
  const registration = { active: {}, pushManager: { getSubscription: vi.fn(async () => current), subscribe } }
  const register = vi.fn(async () => registration)
  const nav = Object.create(navigator)
  Object.defineProperties(nav, { userAgent: { value: agent }, platform: { value: 'Linux' }, maxTouchPoints: { value: 0 } })
  Object.defineProperty(nav, 'serviceWorker', { value: { getRegistration: vi.fn(async () => registration), register, ready: Promise.resolve(registration) }, configurable: true })
  vi.stubGlobal('navigator', nav)
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('matchMedia', () => ({ matches: standalone }))
  vi.stubGlobal('PushManager', class {})
  const requestPermission = vi.fn(async () => granted ? 'granted' : 'denied')
  vi.stubGlobal('Notification', { permission, requestPermission })
  const fetch = vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/events')) return json([
      {event:'INSTANT_RECRUITMENT',enabled:true},{event:'RECRUITMENT_CREATED',enabled:true},{event:'RECRUITMENT_CHANGED',enabled:true},
      {event:'RECRUITMENT_START',enabled:true},{event:'RECRUITMENT_UNANSWERED',enabled:true},
      {event:'RECRUITMENT_FULL',enabled:true},{event:'RECRUITMENT_CLOSED',enabled:true},
      {event:'SCHEDULE_CHANGED',enabled:true},{event:'WEEKLY_CHECK',enabled:true},
      {event:'NOTICE_NEW',enabled:true},{event:'COMMENT_NEW',enabled:true},
      {event:'BOARD_POLL_CREATED',enabled:true},{event:'BOARD_POLL_CLOSED',enabled:true},
    ])
    if (url.endsWith('/quiet-hours')) return json({enabled:true,start:'22:00',end:'08:00'})
    if (url.includes('/events/') && options.method === 'PUT')
      return new Response(null, {status:204})
    if (url.endsWith('/quiet-hours') && options.method === 'PUT')
      return new Response(null, {status:204})
    if (url.endsWith('/preferences')) return json(Array.from(categories, ([category, enabled]) => ({ category, enabled })))
    if (url.includes('/preferences/') && options.method === 'PUT') {
      categories.set(url.split('/').at(-1)!, (JSON.parse(options.body as string) as { enabled: boolean }).enabled)
      return new Response(null, { status: 204 })
    }
    if (url.endsWith('/configuration')) return json({ enabled: configured, publicKey: btoa(String.fromCharCode(4) + '\0'.repeat(64)).replace(/=/g, '') })
    if (url.endsWith('/status')) return json({ subscribed: active })
    if (options.method === 'PUT') { if (savingFails) return json({}, 503); active = true; return new Response(null, { status: 204 }) }
    if (options.method === 'DELETE') { active = false; return new Response(null, { status: 204 }) }
    throw new Error(`Unexpected ${url}`)
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const rendered = render(<QueryClientProvider client={client}><PartyNotifications memberId={memberId} /></QueryClientProvider>)
  return { fetch, requestPermission, subscribe, register, subscription: current, rendered, client, recover: () => { savingFails = false } }
}
function makeSubscription() {
  return { endpoint: 'https://fcm.googleapis.com/fcm/send/device', options: {}, unsubscribe: vi.fn(), toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/device', keys: { p256dh: 'public-key', auth: 'auth-key' } }) }
}

it('카테고리와 개별 푸시 설정은 서버에 저장하고 권한은 자동 요청하지 않는다', async () => {
  const { fetch, requestPermission } = setup()
  const category=await screen.findByRole('switch',{name:'모임'})
  await userEvent.click(screen.getByRole('button',{name:/모임.*7종/}))
  const event=await screen.findByRole('switch',{name:'새 모임 모집'})
  expect(category).toBeChecked()
  expect(event).toBeChecked()
  expect(screen.getByRole('switch',{name:'즉석 모집 생성·정원·성사·취소'})).toBeChecked()
  expect(screen.queryByRole('switch',{name:'대화방'})).not.toBeInTheDocument()
  await userEvent.click(category)
  await waitFor(()=>expect(category).not.toBeChecked())
  const saved=fetch.mock.calls.find(([url, options])=>
    url.endsWith('/preferences/RECRUITMENT') && options.method==='PUT')
  expect(saved).toBeDefined()
  expect(JSON.parse(saved![1].body as string)).toEqual({enabled:false})
  expect(requestPermission).not.toHaveBeenCalled()
})

it('조용한 시간은 입력 중 저장하지 않고 시간 저장을 누르면 한 번에 반영한다', async () => {
  const { fetch } = setup()
  await screen.findByText('22:00 ~ 08:00')
  await userEvent.click(screen.getByRole('button',{name:'시간 변경'}))
  const start=await screen.findByLabelText('시작') as HTMLInputElement
  const save=screen.getByRole('button',{name:'시간 저장'})
  expect(save).toBeDisabled()
  fireEvent.change(start,{target:{value:'21:30'}})
  expect(start).toHaveValue('21:30')
  expect(save).toBeEnabled()
  expect(fetch.mock.calls.some(([url,opts])=>url.endsWith('/quiet-hours')&&opts.method==='PUT')).toBe(false)
  await userEvent.click(save)
  await waitFor(()=>expect(fetch.mock.calls.some(([url,opts])=>
    url.endsWith('/quiet-hours')&&opts.method==='PUT'&&JSON.parse(opts.body as string).start==='21:30')).toBe(true))
})

it('조용한 시간 편집 중 수신 스위치를 전환해도 미저장 시간은 저장되거나 삭제되지 않는다', async () => {
  const {fetch}=setup()
  await screen.findByText('22:00 ~ 08:00')
  await userEvent.click(screen.getByRole('button',{name:'시간 변경'}))
  fireEvent.change(screen.getByLabelText('시작'),{target:{value:'21:30'}})
  await userEvent.click(screen.getByRole('switch',{name:'조용한 시간 사용'}))
  await waitFor(()=>expect(fetch.mock.calls.some(([url,options])=>
    url.endsWith('/quiet-hours') && options?.method==='PUT')).toBe(true))
  const saved = fetch.mock.calls.find(([url,options])=>url.endsWith('/quiet-hours')&&options?.method==='PUT')!
  expect(JSON.parse(saved[1].body as string)).toEqual({enabled:false,start:'22:00',end:'08:00'})
  expect(screen.getByLabelText('시작')).toHaveValue('21:30')
  expect(screen.getByRole('button',{name:'시간 저장'})).toBeEnabled()
})
it('2차 축약에서 그룹 전체 스위치와 세부 펼침은 독립이며 세부 설정이 보존된다', async () => {
  const {fetch,requestPermission}=setup()
  const group=await screen.findByRole('switch',{name:'모임'})
  expect(screen.queryByRole('switch',{name:'새 모임 모집'})).not.toBeInTheDocument()
  const expand=screen.getByRole('button',{name:/모임.*7종/})
  await userEvent.click(expand)
  expect(expand).toHaveAttribute('aria-expanded','true')
  const event=await screen.findByRole('switch',{name:'새 모임 모집'})
  expect(event).toBeChecked()
  await userEvent.click(expand)
  expect(screen.queryByRole('switch',{name:'새 모임 모집'})).not.toBeInTheDocument()
  expect(group).toBeChecked()
  expect(fetch.mock.calls.some(([url,options])=>url.includes('/preferences/RECRUITMENT')&&options.method==='PUT')).toBe(false)
  await userEvent.click(group)
  await waitFor(()=>expect(group).not.toBeChecked())
  await userEvent.click(expand)
  expect(screen.getByRole('switch',{name:'새 모임 모집'})).toBeChecked()
  expect(screen.getByRole('switch',{name:'새 모임 모집'})).toBeDisabled()
  expect(requestPermission).not.toHaveBeenCalled()
})
it('조용한 시간의 축약 요약·편집 취소가 저장 요청을 보내지 않는다', async () => {
  const {fetch}=setup()
  await screen.findByText('22:00 ~ 08:00')
  expect(screen.queryByLabelText('시작')).not.toBeInTheDocument()
  const edit=screen.getByRole('button',{name:'시간 변경'})
  await userEvent.click(edit)
  fireEvent.change(screen.getByLabelText('시작'),{target:{value:'21:00'}})
  await userEvent.click(screen.getByRole('button',{name:'취소'}))
  expect(screen.queryByLabelText('시작')).not.toBeInTheDocument()
  expect(screen.getByText('22:00 ~ 08:00')).toBeInTheDocument()
  expect(fetch.mock.calls.some(([url,options])=>url.endsWith('/quiet-hours')&&options.method==='PUT')).toBe(false)
})
it('설정 화면을 보는 것만으로 알림 권한을 요청하지 않고 버튼을 누르면 구독한다', async () => {
  const { fetch, requestPermission, subscribe } = setup()
  const button = await screen.findByRole('button', { name: '이 파티 알림 켜기' })
  expect(requestPermission).not.toHaveBeenCalled()
  await userEvent.click(button)
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  expect(requestPermission).toHaveBeenCalledOnce()
  expect(subscribe).toHaveBeenCalledWith({ userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) })
  expect(fetch.mock.calls.find(([, options]) => options.method === 'PUT')?.[1].headers).toMatchObject({ Authorization: `Bearer ${session.token}` })
})
it('권한 거절 시 구독하지 않고 설정에서 허용하도록 안내한다', async () => {
  const { fetch, subscribe } = setup({ granted: false })
  await userEvent.click(await screen.findByRole('button', { name: '이 파티 알림 켜기' }))
  expect(await screen.findByRole('status')).toHaveTextContent('알림 권한이 허용되지 않았어요')
  expect(subscribe).not.toHaveBeenCalled()
  expect(fetch.mock.calls.some(([, options]) => options.method === 'PUT')).toBe(false)
})
it('파티 알림을 꺼도 다른 파티에서 쓰는 브라우저 구독은 유지한다', async () => {
  const { subscription, fetch, requestPermission } = setup({ subscribed: true })
  await userEvent.click(await screen.findByRole('button', { name: '이 파티 알림 끄기' }))
  await screen.findByRole('button', { name: '이 파티 알림 켜기' })
  expect(subscription?.unsubscribe).not.toHaveBeenCalled()
  expect(requestPermission).not.toHaveBeenCalled()
  const request = fetch.mock.calls.find(([, options]) => options.method === 'DELETE')!
  expect(JSON.parse(request[1].body as string)).toEqual({ endpoint: subscription?.endpoint })
})
it('서버 저장 실패 시 켜짐으로 표시하지 않고 재시도할 수 있다', async () => {
  const { subscribe } = setup({ failSave: true })
  await userEvent.click(await screen.findByRole('button', { name: '이 파티 알림 켜기' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('알림을 설정하지 못했어요')
  expect(screen.queryByRole('button', { name: '이 파티 알림 끄기' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '이 파티 알림 켜기' }))
  await waitFor(() => expect(subscribe).toHaveBeenCalledOnce())
})
it('서버 키가 준비되지 않았으면 권한 요청 없이 준비 중 안내를 표시한다', async () => {
  const { requestPermission } = setup({ configured: false })
  await screen.findByText('아직 알림 서비스를 준비 중입니다.')
  expect(screen.getByText('푸시 서비스 준비 중')).toBeInTheDocument()
  expect(requestPermission).not.toHaveBeenCalled()
})
it('설치하지 않은 환경은 홈 화면 앱에서 알림을 켜도록 안내한다', () => {
  vi.stubGlobal('navigator', { serviceWorker: {} })
  vi.stubGlobal('matchMedia', () => ({ matches: false }))
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch)
  const client = new QueryClient()
  render(<QueryClientProvider client={client}><PartyNotifications memberId={10} /></QueryClientProvider>)
  expect(screen.getByText(/앱을 홈 화면에 설치한 뒤/)).toBeInTheDocument()
  expect(fetch).not.toHaveBeenCalled()
})

it('처음 입장하면 수신 여부를 묻고 동의한 뒤에만 권한 요청과 구독을 수행한다', async () => {
  const { requestPermission, fetch } = setup({ firstVisit: true })
  expect(await screen.findByRole('dialog', { name: 'Party의 파티 알림을 받을까요?' })).toBeInTheDocument()
  expect(requestPermission).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: '알림 받기' }))
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(requestPermission).toHaveBeenCalledOnce()
  expect(fetch.mock.calls.filter(([, options]) => options.method === 'PUT')).toHaveLength(1)
  expect(localStorage.getItem(notificationChoiceKey(10))).toBe('enabled')
})
it('나중에를 고르면 권한을 요청하지 않고 재입장 시 다시 묻지 않으며 설정에서 켤 수 있다', async () => {
  const first = setup({ firstVisit: true })
  await userEvent.click(await screen.findByRole('button', { name: '나중에' }))
  expect(first.requestPermission).not.toHaveBeenCalled()
  expect(localStorage.getItem(notificationChoiceKey(10))).toBe('later')
  first.rendered.unmount()
  const second = setup({ firstVisit: true })
  await screen.findByRole('button', { name: '이 파티 알림 켜기' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: '이 파티 알림 켜기' }))
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  expect(second.requestPermission).toHaveBeenCalledOnce()
})
it('다른 멤버로 입장하면 별도로 묻고 이미 구독한 멤버에게는 묻지 않는다', async () => {
  localStorage.setItem(notificationChoiceKey(10), 'later')
  const first = setup({ firstVisit: true, memberId: 11 })
  await screen.findByRole('dialog')
  first.rendered.unmount()
  setup({ firstVisit: true, subscribed: true, memberId: 12 })
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
it('처음 동의했더라도 권한 거절이나 서버 실패 시 켜진 것으로 저장하지 않는다', async () => {
  const first = setup({ firstVisit: true, granted: false })
  await userEvent.click(await screen.findByRole('button', { name: '알림 받기' }))
  expect(await screen.findByRole('status')).toHaveTextContent('알림 권한이 허용되지 않았어요')
  expect(localStorage.getItem(notificationChoiceKey(10))).toBe('later')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  first.rendered.unmount()
  localStorage.removeItem(notificationChoiceKey(10))
  const second = setup({ firstVisit: true, failSave: true })
  await userEvent.click(await screen.findByRole('button', { name: '알림 받기' }))
  await screen.findByRole('alert')
  expect(localStorage.getItem(notificationChoiceKey(10))).toBeNull()
  second.recover()
  await userEvent.click(screen.getByRole('button', { name: '알림 받기' }))
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
it('카카오톡에서는 설치 안내를 보여주고 설치된 앱에서 다시 동의를 받는다', async () => {
  const first = setup({ firstVisit: true, standalone: false, agent: 'Android KAKAOTALK' })
  await userEvent.click(await screen.findByRole('button', { name: '알림 받기' }))
  expect(screen.getByRole('dialog', { name: '앱 설치 후 알림을 켜 주세요' })).toBeInTheDocument()
  expect(screen.getByRole('link', { name: '앱 설치하러 외부 브라우저 열기' })).toBeInTheDocument()
  expect(first.requestPermission).not.toHaveBeenCalled()
  expect(localStorage.getItem(notificationChoiceKey(10))).toBe('install')
  await userEvent.click(screen.getByRole('button', { name: '설치 후 설정할게요' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  first.rendered.unmount()
  setup({ firstVisit: true })
  await screen.findByRole('button', { name: '알림 받기' })
})
it('지원하는 일반 브라우저는 앱 설치 없이도 첫 입장에서 알림을 켤 수 있다', async () => {
  const { requestPermission } = setup({ firstVisit: true, standalone: false })
  await userEvent.click(await screen.findByRole('button', { name: '알림 받기' }))
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  expect(requestPermission).toHaveBeenCalledOnce()
})
it('iPhone 브라우저에서는 직접 권한을 요청하지 않고 홈 화면 앱 설치를 안내한다', async () => {
  const { requestPermission } = setup({ firstVisit: true, standalone: false, agent: 'iPhone Safari' })
  await userEvent.click(await screen.findByRole('button', { name: '알림 받기' }))
  expect(screen.getByText(/앱을 설치한 뒤 PartySync 아이콘으로 실행/)).toBeInTheDocument()
  expect(requestPermission).not.toHaveBeenCalled()
})
it('선택 저장이 차단되어도 나중에를 누르면 현재 화면에서 안내를 닫을 수 있다', async () => {
  setup({ firstVisit: true })
  await screen.findByRole('dialog')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Blocked') })
  await userEvent.click(screen.getByRole('button', { name: '나중에' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('기존 동의 상태에서 브라우저 구독만 남아 있으면 서버 연결을 자동 복구하고 권한은 다시 요청하지 않는다', async () => {
  const {fetch,requestPermission,subscribe} = setup({choice:'enabled',browserSubscription:true,permission:'granted'})
  await screen.findByRole('button',{name:'이 파티 알림 끄기'})
  expect(fetch.mock.calls.some(([url,opts])=>url.endsWith('/subscription') && opts.method==='PUT')).toBe(true)
  expect(requestPermission).not.toHaveBeenCalled()
  expect(subscribe).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog',{name:'파티 알림 연결이 끊겼습니다'})).not.toBeInTheDocument()
})
it('기존 동의자에게 브라우저 구독이 없으면 재연결을 안내하고 버튼으로만 재구독한다', async () => {
  const {requestPermission,subscribe} = setup({choice:'enabled',permission:'granted'})
  const dialog = await screen.findByRole('dialog',{name:'파티 알림 연결이 끊겼습니다'})
  expect(requestPermission).not.toHaveBeenCalled()
  expect(subscribe).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button',{name:'알림 다시 연결'}))
  await screen.findByRole('button',{name:'이 파티 알림 끄기'})
  expect(subscribe).toHaveBeenCalledOnce()
  expect(requestPermission).not.toHaveBeenCalled()
  expect(dialog).not.toBeInTheDocument()
})
it('기존 동의자가 재연결 안내를 닫아도 동의를 삭제하지 않으며 설정에 끊김 상태가 표시된다', async () => {
  setup({choice:'enabled',permission:'denied'})
  await screen.findByRole('dialog',{name:'파티 알림 연결이 끊겼습니다'})
  await userEvent.click(screen.getByRole('button',{name:'나중에'}))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByText('알림 연결 끊김 · 재연결 필요')).toBeInTheDocument()
  expect(localStorage.getItem(notificationChoiceKey(10))).toBe('enabled')
})
it('사용자가 직접 알림을 끈 상태에서는 재구독과 재연결 안내가 실행되지 않는다', async () => {
  const {fetch,requestPermission}=setup({choice:'disabled',permission:'granted',browserSubscription:true})
  await screen.findByRole('button',{name:'이 파티 알림 켜기'})
  expect(fetch.mock.calls.some(([url,opts])=>url.endsWith('/subscription') && opts.method==='PUT')).toBe(false)
  expect(requestPermission).not.toHaveBeenCalled()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
it('명시적으로 끄면 이후에 자동 복구하지 않도록 선택을 구분해 저장한다', async () => {
  setup({choice:'enabled',subscribed:true,permission:'granted'})
  await userEvent.click(await screen.findByRole('button',{name:'이 파티 알림 끄기'}))
  await screen.findByRole('button',{name:'이 파티 알림 켜기'})
  expect(localStorage.getItem(notificationChoiceKey(10))).toBe('disabled')
})

type WorkerEvent = { data?: { json: () => unknown }; notification?: { close: () => void; data: { url: string; scope?: string } }; waitUntil: (value: Promise<unknown>) => void }
function worker(windows: Array<{url:string;focus:()=>Promise<unknown>;navigate?: (url:string)=>Promise<unknown>;postMessage?: (payload:unknown, ports:unknown[])=>void}> = [], withChannel = false) {
  const listeners: Record<string, (event: WorkerEvent) => void> = {}
  const showNotification = vi.fn<(_title:string,_options:Record<string,unknown>) => Promise<void>>().mockResolvedValue(undefined)
  const openWindow = vi.fn(async () => undefined)
  const focus = vi.fn(async () => undefined)
  const self = { addEventListener: (name: string, listener: (event: WorkerEvent) => void) => { listeners[name] = listener }, registration: { showNotification }, location: { origin: 'https://party.example' }, clients: { matchAll: async () => windows, openWindow }, skipWaiting: vi.fn() }
  class FakeMessageChannel {
    port1:{onmessage:((event:{data:string})=>void)|null;close:()=>void} = {onmessage:null,close:()=>{}}
    port2 = {close:()=>{},postMessage:(message:string)=>this.port1.onmessage?.({data:message})}
  }
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self, URL, ...(withChannel?{MessageChannel:FakeMessageChannel,setTimeout,clearTimeout}:{})
  })
  return { listeners, showNotification, openWindow, focus }
}
it('서비스 워커가 닫힌 앱에서도 알림을 표시하고 외부 URL을 열지 않는다', async () => {
  const { listeners, showNotification, openWindow } = worker()
  let pending: Promise<unknown> = Promise.resolve()
  const waitUntil = (value: Promise<unknown>) => { pending = value }
  listeners.push({ data: { json: () => ({ title: 'Party', body: 'Member changed', url: 'https://evil.example/', tag: 'party' }) }, waitUntil })
  await pending
  expect(showNotification).toHaveBeenCalledWith('Party', expect.objectContaining({ body: 'Member changed', data: { url: '/account/groups' } }))
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '//evil.example' } }, waitUntil })
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/account/groups')
})
it.each(['일정 변경','고정 공지','새 댓글','새 게시판 투표','게시판 투표 마감',
  '새 모임 투표','모임 일정 변경','모임 정원 충족','모임 투표 마감','모임 시작 알림',
  '모임 투표 미응답','이번 주 일정 확인'])('창 없이도 %s 푸시에 동일한 단색 알림 아이콘만 표시한다',async title=>{
  const {listeners,showNotification}=worker()
  let pending:Promise<unknown>=Promise.resolve()
  listeners.push({data:{json:()=>({title,body:'새 알림',url:'/groups/1',tag:'delivery:1',
    icon:'https://example.invalid/user-profile.png',image:'https://example.invalid/photo.png',
    badge:'https://example.invalid/badge.png'})},waitUntil:value=>{pending=value}})
  await pending
  const options=showNotification.mock.calls[0]?.[1] as unknown as Record<string,unknown>
  expect(showNotification).toHaveBeenCalledWith(title,expect.objectContaining({
    icon:'/icons/notification-icon-96.png?v=monochrome-20261215',
    badge:'/icons/notification-badge-96.png?v=monochrome-20261215',tag:'delivery:1'
  }))
  expect(options).not.toHaveProperty('image')
})
it('태그가 없거나 손상된 푸시가 다른 알림을 같은 태그로 덮지 않는다',async()=>{
  const {listeners,showNotification}=worker()
  let pending:Promise<unknown>=Promise.resolve()
  listeners.push({data:{json:()=>({title:{unexpected:true},body:null,tag:null})},waitUntil:value=>{pending=value}})
  await pending
  expect(showNotification).toHaveBeenCalledWith('PartySync 알림',expect.not.objectContaining({tag:expect.anything()}))
})
it('알림 카드와 상태 표시줄의 승인된 아이콘 자산이 배포에 포함된다',()=>{
  for(const name of ['notification-icon-96.png','notification-badge-96.png']){
    const data=readFileSync('public/icons/'+name)
    expect(data.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(data.readUInt32BE(16)).toBe(96)
    expect(data.readUInt32BE(20)).toBe(96)
  }
})
it('서비스 워커가 승인된 모임 상세 경로만 열고 외부 경로를 차단한다', async () => {
  const { listeners, openWindow } = worker()
  let pending: Promise<unknown> = Promise.resolve()
  const waitUntil = (value: Promise<unknown>) => { pending = value }
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '/groups/42/recruitments/10' } }, waitUntil })
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/groups/42/recruitments/10')
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '/groups/42/lounge' } }, waitUntil })
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/groups/42/lounge')
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '/groups/42/lounge/jukebox/3' } }, waitUntil })
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/account/groups')
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '/groups/42/../../admin' } }, waitUntil })
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/account/groups')
})

it('알림을 누르면 해당 파티를 열고 손상된 데이터도 기본 알림으로 표시한다', async () => {
  const { listeners, openWindow, showNotification } = worker()
  let pending: Promise<unknown> = Promise.resolve()
  const waitUntil = (value: Promise<unknown>) => { pending = value }
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '/groups/42' } }, waitUntil })
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/groups/42')
  listeners.push({ data: { json: () => { throw new Error('bad payload') } }, waitUntil })
  await pending
  expect(showNotification).toHaveBeenCalledWith('PartySync 알림', expect.objectContaining({ body: '파티에 새로운 소식이 있어요.' }))
})


it('다른 PartySync 화면이 이미 열려 있으면 새 탭 대신 기존 화면을 이동한다',async()=>{
  const focus=vi.fn(async()=>undefined)
  const navigate=vi.fn(async()=>undefined)
  const client={url:'https://party.example/groups/42/posts',focus,navigate}
  const {listeners,openWindow}=worker([client])
  let pending:Promise<unknown>=Promise.resolve()
  listeners.notificationclick({notification:{close:vi.fn(),data:{url:'/groups/42'}},waitUntil:promise=>{pending=promise}})
  await pending
  expect(focus).toHaveBeenCalledOnce()
  expect(navigate).toHaveBeenCalledWith('https://party.example/groups/42')
  expect(openWindow).not.toHaveBeenCalled()
})
it('새 탭을 열지 않고 기존 탭에 React Router 경로를 전달하며 전체 새로고침을 피한다',async()=>{
  const focus=vi.fn(async()=>undefined)
  const navigate=vi.fn(async()=>undefined)
  const postMessage=vi.fn((_payload:unknown,ports:unknown[])=>{
    (ports[0] as {postMessage:(message:string)=>void}).postMessage('handled')
  })
  const {listeners,openWindow}=worker([{url:'https://party.example/groups/42/posts',focus,navigate,postMessage}],true)
  let pending:Promise<unknown>=Promise.resolve()
  listeners.notificationclick({notification:{close:vi.fn(),data:{url:'/groups/42'}},waitUntil:promise=>{pending=promise}})
  await pending
  expect(postMessage).toHaveBeenCalledOnce()
  const [payload, ports]=postMessage.mock.calls[0]
  expect((payload as {type:string;path:string}).type).toBe('partysync:notification-navigation')
  expect((payload as {type:string;path:string}).path).toBe('/groups/42')
  expect(ports).toHaveLength(1)
  expect(focus).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  expect(openWindow).not.toHaveBeenCalled()
})

it('기존 창의 목적지와 알림 URL이 같으면 다시 이동시키거나 새 창을 열지 않는다',async()=>{
  const focus=vi.fn(async()=>undefined)
  const navigate=vi.fn(async()=>undefined)
  const {listeners,openWindow}=worker([{url:'https://party.example/groups/42',focus,navigate}])
  let pending:Promise<unknown>=Promise.resolve()
  listeners.notificationclick({notification:{close:vi.fn(),data:{url:'/groups/42'}},waitUntil:promise=>{pending=promise}})
  await pending
  expect(focus).toHaveBeenCalledOnce()
  expect(navigate).not.toHaveBeenCalled()
  expect(openWindow).not.toHaveBeenCalled()
})

it.each([true, false])('다른 계정의 URL 일치 탭을 선택하지 않는다 (대상 탭 있음: %s)', async hasMatchingTab => {
  const respond = (message: string) => vi.fn((_payload: unknown, ports: unknown[]) => {
    (ports[0] as { postMessage: (value: string) => void }).postMessage(message)
  })
  const wrong = { url: 'https://party.example/groups/42', focus: vi.fn(), navigate: vi.fn(), postMessage: respond('different-scope') }
  const right = { url: 'https://party.example/', focus: vi.fn(), navigate: vi.fn(),
    postMessage: vi.fn((payload: unknown, ports: unknown[]) => {
      const message = (payload as { type: string }).type === 'partysync:notification-scope' ? 'matching-scope' : 'handled'
      respond(message)(payload, ports)
    }),
  }
  const { listeners, openWindow } = worker(hasMatchingTab ? [wrong, right] : [wrong], true)
  let pending: Promise<unknown> = Promise.resolve()
  listeners.notificationclick({ notification: { close: vi.fn(), data: { url: '/groups/42', scope: 'account:2' } }, waitUntil: promise => { pending = promise } })
  await pending
  expect(wrong.focus).not.toHaveBeenCalled()
  expect(wrong.navigate).not.toHaveBeenCalled()
  expect(right.navigate).not.toHaveBeenCalled()
  if (hasMatchingTab) {
    expect(right.focus).toHaveBeenCalledOnce()
    expect(right.postMessage.mock.calls[1][0]).toMatchObject({ type: 'partysync:notification-navigation', scope: 'account:2', path: '/groups/42' })
    expect(openWindow).not.toHaveBeenCalled()
  } else expect(openWindow).toHaveBeenCalledWith('https://party.example/notifications')
})

it('설정 모음의 재사용 제어는 해당 파티 인증으로만 구독하고 진입 시 권한을 묻지 않는다', async () => {
  const { fetch, rendered, client, requestPermission } = setup()
  rendered.unmount()
  const second = { ...session, groupId: 2, token: 'B'.repeat(43), revision: 'second', name: 'Second' }
  render(<QueryClientProvider client={client}><PartyNotificationControl session={second} cacheKey={['group', 2, 'second']} memberId={20} promptFirstVisit={false} /></QueryClientProvider>)
  const enable = await screen.findByRole('button', { name: '이 파티 알림 켜기' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(requestPermission).not.toHaveBeenCalled()
  await userEvent.click(enable)
  await screen.findByRole('button', { name: '이 파티 알림 끄기' })
  const puts = fetch.mock.calls.filter(([, init]) => init.method === 'PUT')
  expect(puts).toHaveLength(1)
  expect(puts[0][1].headers).toMatchObject({ Authorization: 'Bearer ' + second.token })
})

it('새 게시판 투표 푸시는 기본으로 켜지고 게시판 세부 설정에서 끌 수 있다',async()=>{
  const {fetch}=setup()
  const expand=await screen.findByRole('button',{name:/게시판.*4종/})
  await userEvent.click(expand)
  const created=await screen.findByRole('switch',{name:'새 게시판 투표'})
  expect(created).toBeChecked()
  const closed=screen.getByRole('switch',{name:'게시판 투표 마감'})
  expect(closed).toBeChecked()
  await userEvent.click(created)
  await waitFor(()=>expect(fetch.mock.calls.some(([url,options])=>
    url.endsWith('/events/BOARD_POLL_CREATED') &&
    options.method==='PUT' && JSON.parse(options.body as string).enabled===false)).toBe(true))
})

it.each(['SCHEDULE_CHANGED','WEEKLY_CHECK'])('기존 일정 푸시 %s는 홈이 아닌 새 캘린더를 연다',async(event)=>{
  const {listeners,showNotification,openWindow}=worker()
  let pending:Promise<unknown>=Promise.resolve()
  const waitUntil=(value:Promise<unknown>)=>{pending=value}
  listeners.push({data:{json:()=>({title:'일정 확인',event,url:'/groups/42'})},waitUntil})
  await pending
  expect(showNotification).toHaveBeenCalledWith('일정 확인',expect.objectContaining({data:expect.objectContaining({url:'/groups/42/calendar'})}))
  listeners.notificationclick({notification:{close:vi.fn(),data:{url:'/groups/42/calendar'}},waitUntil})
  await pending
  expect(openWindow).toHaveBeenCalledWith('https://party.example/groups/42/calendar')
})
