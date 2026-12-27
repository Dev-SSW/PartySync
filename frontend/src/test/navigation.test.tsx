import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { createPartyBrowserRouter, routes } from '../App'
import { partyRouteChain } from '../features/pwa/navigation'
import type { RouteObject } from 'react-router-dom'
import { AuthProvider } from '../features/member/Auth'
import { readSessions, writeSessions } from '../features/member/storage'
import { storeAccount, readAccount } from '../features/account/accountStorage'
import { seoulToday } from '../utils/schedule'
import { readDefaultParty, writeDefaultParty } from '../features/party/defaultPartyStorage'

const expiry = '2030-01-01T00:00:00Z', accountToken = 'u_' + 'A'.repeat(43)
const memberToken = (id: number) => 'm_' + String(id).repeat(43)
const guestToken = 'G'.repeat(43)
const user = { userId: 1, loginId: 'raidmaster', createdAt: '' }
const groups = [1, 2].map(id => ({ groupId: id, groupName: id === 1 ? '주말 레이드 파티' : '스터디 파티',
  memberId: id * 10, nickname: id === 1 ? '레온' : '레인', role: id === 1 ? 'OWNER' : 'MEMBER', joinedAt: '' }))
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
function setup(path = '/groups/1/help', options: { mobile?: boolean; account?: boolean; guest?: boolean; owner?: boolean; entryFails?: boolean; entryDelay?: Promise<void>; logoutFails?: boolean; claim?: Promise<Response>; browser?: boolean; meetings?: boolean; starting?: string } = {}) {
  if (options.mobile) vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  if (options.account !== false) {
    storeAccount({ user, token: accountToken, expiresAt: expiry, revision: 'account' })
    writeSessions([{ groupId: 1, name: groups[0].groupName, token: memberToken(1), accountUserId: 1, expiresAt: expiry, revision: 'linked' }])
  } else writeSessions([{ groupId: 1, name: groups[0].groupName, token: guestToken, revision: 'guest-one' }])
  if (options.guest) writeSessions([...readSessions(), { groupId: 3, name: '프로젝트 협업 파티', token: guestToken, revision: 'guest-three' }])
  let attendance='UNDECIDED', attendanceSource='NONE'
  let homeReads=0
  let discord={available:true,connected:false,plannedEnabled:true,instantEnabled:true,testStatus:'NONE'}
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'https://test.invalid').pathname
    if (path === '/api/auth/refresh') return json({}, 401)
    if (path === '/api/members/me/notifications/unread-count') return json({ count: 0 })
    if (path === '/api/members/me/notifications') return json({ content: [], page: 0, size: 20, totalElements: 0, hasNext: false })
    if (path === '/api/account/me') return json(user)
    if (path === '/api/account/groups') return json(groups)
    if (path === '/api/account/memberships/claim' && options.claim) return options.claim
    if (path === '/api/auth/logout') return options.logoutFails ? json({}, 503) : new Response(null, { status: 204 })
    if (path === '/api/members/me/session/logout') return new Response(null, { status: 204 })
    if (path === '/api/account/groups/2/session') {
      await options.entryDelay
      return options.entryFails ? json({}, 503) : json({
      group: { groupId: 2, name: groups[1].groupName, description: '', memberCount: 1, createdAt: '' },
      member: { memberId: 20, nickname: '레인', role: 'MEMBER', joinedAt: '' }, memberAccessToken: memberToken(2), expiresAt: expiry,
      })
    }
    if (path === '/api/members/me') {
      const token = (init.headers as Record<string, string>)?.Authorization
      const id = token === 'Bearer ' + memberToken(2) ? 2 : token === 'Bearer ' + guestToken && options.guest ? 3 : 1
      return json({ memberId: id * 10, groupId: id, nickname: id === 1 ? '레온' : '레인', role: options.owner === false || id > 1 ? 'MEMBER' : 'OWNER' })
    }
    if (path.endsWith('/discord')) {
      if(init.method==='PUT'){
        const input=JSON.parse(init.body as string)
        discord={...discord,connected:true,plannedEnabled:input.plannedEnabled,instantEnabled:input.instantEnabled}
      }
      if(init.method==='DELETE'){discord={...discord,connected:false};return new Response(null,{status:204})}
      return json(discord)
    }
    if (path.endsWith('/discord/test')){discord={...discord,testStatus:'PENDING'};return json(discord)}
    if (path.endsWith('/attendance/today')) {
      if(init.method==='PUT'){attendance=JSON.parse(init.body as string).response;attendanceSource='MANUAL'}
      return json({date:seoulToday(),members:[
        {memberId:10,nickname:'레온',response:attendance,source:attendanceSource},
        {memberId:11,nickname:'다른 멤버',response:'ATTENDING',source:'SCHEDULE'}]})
    }
    if (path.endsWith('/members')) return json([{ memberId: 10, nickname: '레온', role: 'OWNER', joinedAt: '' }, { memberId: 11, nickname: '다른 멤버', role: 'MEMBER', joinedAt: '' }])
    if (path.endsWith('/invite')) return json({ groupId: 1, inviteCode: 'invite-code' })
    if (path.includes('override')) return json([])
    if (path.includes('availability')) return path.endsWith('weekly-availability') ? json({ slots: [] }) : json({ groupId: 1, days: [] })
    const meetings = Array.from({length:3},(_,i)=>({recruitmentId:i+1,groupId:1,authorMemberId:10,authorNickname:'레온',
      title:'테스트 모임 '+(i+1),description:'',startsAt:'2030-01-01T10:00:00Z',responseDeadline:'2030-01-01T09:00:00Z',
      capacity:3,participatingCount:1,availableSeats:2,status:'OPEN',myResponse:null,participants:[],version:0}))
    if (path.endsWith('/recruitments/home')) return json({ongoing:options.meetings?meetings:[],
      upcoming:options.starting&&homeReads++===0?[{...meetings[0],startsAt:options.starting,status:'CLOSED'}]:[],
      serverTime:new Date().toISOString(),instant:[],monthlySuccess:3})
    if (path.endsWith('/recruitments/calendar')) return json([])
    if (options.meetings && path.endsWith('/recruitments/1')) return json(meetings[0])
    if (path.endsWith('/recruitments')) return json({ content: options.meetings ? meetings : [], page: 0, size: 12, totalElements: 0, totalPages: 0, hasNext: false })
    if (path.endsWith('/posts')) return json({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, hasNext: false })
    if (path.endsWith('/jukebox/playlists')) return json([])
    if (path.endsWith('/push/preferences') || path.endsWith('/push/events')) return json([])
    if (path.endsWith('/categories')) return json([])
    if (path.includes('/push/')) return json({ enabled: false })
    if (init.method === 'DELETE') return new Response(null, { status: 204 })
    const id = path.includes('/2') ? 2 : 1
    return json({ groupId: id, name: groups[id - 1].groupName, description: '함께 즐기는 파티', memberCount: 2, createdAt: '' })
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 }, mutations: { retry: false } } })
  if (options.browser) window.history.replaceState({idx:0,usr:null,key:'default'},'',path)
  const router = options.browser ? createPartyBrowserRouter() : createMemoryRouter(routes, { initialEntries: [path] })
  const view = render(<QueryClientProvider client={client}><AuthProvider><RouterProvider router={router} /></AuthProvider></QueryClientProvider>)
  return { router, fetch, view, refreshDiscord: async (changes: Partial<typeof discord>) => {
    discord = { ...discord, ...changes }
    await client.invalidateQueries({ predicate: query => query.queryKey.at(-1) === 'discord' })
  } }
}
describe('공통 프레임과 내비게이션', () => {
  it('프로필 메뉴를 열고 로그인 화면을 다녀와도 메뉴가 다시 열리지 않는다', async () => {
    const {router} = setup('/groups/1/help')
    await userEvent.click(await screen.findByRole('button', {name:'프로필 메뉴'}))
    await screen.findByRole('dialog', {name:'프로필'})
    await act(async () => { await router.navigate('/login') })
    expect(screen.queryByRole('button', {name:'프로필 메뉴'})).not.toBeInTheDocument()
    await act(async () => { await router.navigate(-1) })
    expect(await screen.findByRole('button', {name:'프로필 메뉴'})).toHaveAttribute('aria-expanded','false')
  })
  it('파티 선택을 닫고 다른 화면으로 이동하면 대기 중이던 입장은 탐색하지 않는다', async () => {
    let release!: () => void
    const entryDelay = new Promise<void>(resolve => { release = resolve })
    const {router,fetch} = setup('/groups/1/help', {entryDelay})
    await userEvent.click(await screen.findByRole('button',{name:/현재 파티/}))
    const panel = await screen.findByRole('dialog',{name:'파티 선택'})
    await userEvent.click(await within(panel).findByRole('button',{name:/스터디 파티/}))
    await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/groups/2/session'))).toBe(true))
    await userEvent.click(within(panel).getByRole('button',{name:'파티 선택 닫기'}))
    await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 선택'})).not.toBeInTheDocument())
    await act(async()=>{ await router.navigate('/support');release() })
    expect(router.state.location.pathname).toBe('/support')
    expect(readSessions().some(session=>session.groupId===2)).toBe(false)
  })
  it('파티장은 Discord 설정을 연결하고 테스트 전송할 수 있으며 웹훅은 다시 표시하지 않는다', async () => {
    const {fetch,router}=setup('/groups/1/manage')
    await userEvent.click(await within(await screen.findByRole('navigation',{name:'파티 메뉴'})).findByRole('link',{name:/Discord 연동/}))
    expect(router.state.location.pathname).toBe('/groups/1/discord')
    const url=await screen.findByLabelText('Webhook URL')
    expect(url).toHaveAttribute('type','password')
    await userEvent.type(url,'https://discord.com/api/webhooks/123456789012345678/fake_fixture_token_0123456789')
    await userEvent.click(screen.getByRole('switch',{name:'즉석 모임 모집'}))
    await userEvent.click(screen.getByRole('button',{name:'저장'}))
    await screen.findByText('연결됨')
    expect(screen.getByLabelText('Webhook URL')).toHaveValue('')
    expect(screen.getByRole('switch',{name:'즉석 모임 모집'})).not.toBeChecked()
    await userEvent.click(screen.getByRole('button',{name:'테스트 전송'}))
    await screen.findByText('전송 대기 중')
    expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/discord/test')&&init?.method==='POST')).toBe(true)
    await userEvent.click(screen.getByRole('link',{name:'파티 관리로'}))
    expect(router.state.location.pathname).toBe('/groups/1/manage')
  })
  it('일반 멤버는 Discord 설정 링크와 직접 진입 권한이 없다',async()=>{
    const {router,fetch}=setup('/groups/1/manage',{owner:false})
    await screen.findByRole('heading',{name:'파티 관리',level:1})
    expect(screen.queryByRole('link',{name:/Discord 연동/})).not.toBeInTheDocument()
    await act(async()=>{await router.navigate('/groups/1/discord')})
    await screen.findByText('파티장만 Discord 연동을 관리할 수 있습니다.')
    expect(fetch.mock.calls.some(([url])=>url.endsWith('/discord'))).toBe(false)
  })
  it('Discord 설정 재조회가 URL 초안을 지우지 않고 편집한 토글만 반영한다', async () => {
    const { fetch, refreshDiscord } = setup('/groups/1/discord')
    const field = await screen.findByLabelText('Webhook URL')
    await userEvent.type(field, 'https://discord.com/api/webhooks/123456789012345678/fake_fixture_token_0123456789')
    await userEvent.click(screen.getByRole('switch', { name: '즉석 모임 모집' }))
    await act(async () => { await refreshDiscord({ connected: true, plannedEnabled: false }) })
    const rebase = await screen.findByRole('button', { name: '최신 설정으로 계속 편집' })
    expect(field).toHaveValue('https://discord.com/api/webhooks/123456789012345678/fake_fixture_token_0123456789')
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled()
    await userEvent.click(rebase)
    expect(screen.getByRole('switch', { name: '일반 모임 투표' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: '즉석 모임 모집' })).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await screen.findByText('연동 설정을 저장했습니다.')
    const save = fetch.mock.calls.find(([url, init]) => url.endsWith('/discord') && init?.method === 'PUT')
    expect(JSON.parse(save?.[1]?.body as string)).toMatchObject({ plannedEnabled: false, instantEnabled: false })
    expect(field).toHaveValue('')
  })
  it('파티 홈의 참석 상태와 즉석 모집은 동일한 React 키를 사용하지 않는다', async () => {
    const error = vi.spyOn(console, 'error')
    try {
      setup('/groups/1')
      await screen.findByRole('group', {name:'오늘 내 참석 여부'})
      await screen.findByRole('button', {name:'즉석 모집'})
      expect(error.mock.calls.some(args => args.some(arg => typeof arg === 'string' && arg.includes('Encountered two children with the same key')))).toBe(false)
    } finally { error.mockRestore() }
  })
  it('즉석 모집과 성사 횟수는 홈에만 노출되고 모집 입력창을 열 수 있다', async () => {
    setup('/groups/1')
    await screen.findByText(/이번 달 모집 성사/)
    expect(screen.getByText('3회')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button',{name:'즉석 모집'}))
    const modal=await screen.findByRole('dialog',{name:'즉석 모임 모집'})
    expect(within(modal).getByLabelText('정원 (본인 포함)')).toHaveValue(2)
    expect(within(modal).getByRole('button',{name:'모집 시작'})).toBeDisabled()
    await userEvent.click(within(modal).getByRole('button',{name:'닫기'}))
    expect(screen.queryByRole('dialog',{name:'즉석 모임 모집'})).not.toBeInTheDocument()
  })
  it('다가오는 모임의 시작 시각에 홈 목록을 다시 조회한다', async () => {
    const timers=vi.spyOn(window,'setTimeout')
    try {
      const {fetch}=setup('/groups/1',{starting:new Date(Date.now()+120_000).toISOString()})
      const upcoming=await screen.findByRole('region',{name:'다가오는 모임'})
      expect(await within(upcoming).findByRole('link',{name:/테스트 모임 1/})).toBeInTheDocument()
      const scheduled=timers.mock.calls.find(([,delay])=>delay!==undefined&&delay>110_000&&delay<=120_001)
      expect(scheduled).toBeDefined()
      await act(async()=>{(scheduled![0] as () => void)()})
      expect(await within(upcoming).findByText('다가오는 모임이 없습니다.')).toBeInTheDocument()
      expect(fetch.mock.calls.filter(([url])=>url.endsWith('/recruitments/home'))).toHaveLength(2)
    } finally {timers.mockRestore()}
  })
  it('파티 기본 홈은 최대 두 모임과 단일 전체 보기를 표시하고 상세에서 홈으로 복귀한다', async () => {
    const { router, fetch } = setup('/groups/1',{meetings:true})
    await screen.findByRole('heading',{name:'주말 레이드 파티'})
    const first=await screen.findByRole('link',{name:/테스트 모임 1/})
    expect(screen.getByRole('link',{name:/테스트 모임 2/})).toBeInTheDocument()
    expect(screen.queryByRole('link',{name:/테스트 모임 3/})).not.toBeInTheDocument()
    expect(screen.getAllByRole('link',{name:'전체 모임'})).toHaveLength(1)
    expect(fetch.mock.calls.some(([url])=>url.includes('/availability?'))).toBe(false)
    await userEvent.click(first)
    await screen.findByRole('heading',{name:'테스트 모임 1'})
    await userEvent.click(screen.getByRole('link',{name:'파티 홈'}))
    expect(router.state.location.pathname).toBe('/groups/1')
    await userEvent.click(await screen.findByRole('button',{name:'모임 투표'}))
    expect(await screen.findByRole('dialog',{name:'모임 투표 만들기'})).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/groups/1')
  })
  it('오늘 참석 현황은 일정 등록자를 집계하고 미등록자의 응답만 저장한다',async()=>{
    const {fetch}=setup('/groups/1')
    const group=await screen.findByRole('group',{name:'오늘 내 참석 여부'})
    const heads = screen.getAllByRole('heading', { level: 2 }).map(heading => heading.textContent)
    expect(heads.filter(name => ['오늘 참석 현황', '즉석 모임', '모임', '다가오는 모임'].includes(name ?? '')))
      .toEqual(['오늘 참석 현황', '즉석 모임', '모임', '다가오는 모임'])
    expect(screen.getByText('다른 멤버', { selector: '.daily-attendance-count.attending li' })).toBeVisible()
    expect(screen.getByText('레온', { selector: '.daily-attendance-count.undecided li' })).toBeVisible()
    const button=within(group).getByRole('button',{name:'참석'})
    expect(button).toHaveAttribute('aria-pressed','false')
    await userEvent.click(button)
    await waitFor(()=>expect(button).toHaveAttribute('aria-pressed','true'))
    expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/attendance/today') && init?.method==='PUT' &&
      JSON.parse(init.body as string).response==='ATTENDING')).toBe(true)
    expect(screen.getByText('2명',{selector:'.daily-attendance-count strong'})).toBeInTheDocument()
  })
  it('구버전 날짜 링크는 날짜를 보존한 캘린더로 이동한다', async () => {
    const {router}=setup('/groups/1?date=2030-01-01')
    await screen.findByRole('region',{name:'월간 캘린더'})
    expect(router.state.location.pathname+router.state.location.search).toBe('/groups/1/calendar?date=2030-01-01')
  })
  it('Android 브라우저에서 장시간 메뉴 탐색 후 정해진 상위 계층과 캘린더로 복귀한다',async()=>{
    const before=window.location.pathname+window.location.search
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome/144')
    const {router,view}=setup('/groups/1/posts?page=2',{browser:true,mobile:true})
    const route=async(path:string,index:number)=>waitFor(()=>{
      expect(router.state.location.pathname+router.state.location.search).toBe(path)
      expect(window.history.state?.idx).toBe(index)
    })
    const tab=async(name:string)=>userEvent.click(within(await screen.findByRole('navigation',{name:'모바일 파티 메뉴'})).getByRole('link',{name}))
    const back=async()=>{await act(async()=>{await router.navigate(-1)})}
    try{
      await route('/groups/1/posts?page=2',1)
      await tab('파티 관리')
      await route('/groups/1/manage',1)
      for(const [name,segment] of [['멤버 관리','members'],['초대하기','invite'],['파티 설정','settings'],['도움말','help'],['멤버 관리','members']]){
        const heading=await screen.findByRole('heading',{name:'파티 관리',level:1})
        await userEvent.click(within(heading.closest('section')!).getByRole('link',{name:new RegExp(name)}))
        await route('/groups/1/'+segment,2)
        await userEvent.click(await screen.findByRole('link',{name:'파티 관리로'}))
        await route('/groups/1/manage',1)
      }
      const heading=await screen.findByRole('heading',{name:'파티 관리',level:1})
      await userEvent.click(within(heading.closest('section')!).getByRole('link',{name:/멤버 관리/}))
      await route('/groups/1/members',2)
      await tab('라운지')
      await route('/groups/1/lounge',1)
      await tab('파티 관리')
      await route('/groups/1/manage',1)
      await back()
      await route('/groups/1',0)
      await tab('게시판')
      await route('/groups/1/posts',1)
      await userEvent.click(await screen.findByRole('button',{name:'알림함'}))
      await userEvent.click(within(await screen.findByRole('dialog',{name:'최근 알림'})).getByRole('link',{name:'전체 알림함 보기'}))
      await route('/groups/1/notifications',1)
      await userEvent.click(await screen.findByRole('link',{name:'알림 설정'}))
      await route('/groups/1/notification-settings',2)
      await back();await route('/groups/1/notifications',1)
      await back();await route('/groups/1',0)
    }finally{view.unmount();router.dispose();window.history.replaceState(null,'',before)}
  },30000)
  it('Android 내부 탭은 동급 탭을 버리고 각 기본 화면으로 돌아간다',async()=>{
    const before=window.location.pathname+window.location.search
    vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome/144')
    const {router,view}=setup('/groups/1/lounge',{browser:true,mobile:true})
    const route=async(path:string,idx:number)=>waitFor(()=>{
      expect(router.state.location.pathname+router.state.location.search).toBe(path)
      expect(window.history.state?.idx).toBe(idx)
    })
    const click=async(name:string)=>userEvent.click(await screen.findByRole('button',{name}))
    const back=async()=>{await act(async()=>{await router.navigate(-1)})}
    try{
      await route('/groups/1/lounge',1)
      await click('파티 놀이');await route('/groups/1/lounge?tab=games',2)
      await click('사다리 타기');await route('/groups/1/lounge?tab=games&game=ladder',3)
      await click('팀 밸런서');await route('/groups/1/lounge?tab=games&game=balance',3)
      await back();await route('/groups/1/lounge?tab=games',2)
      expect(screen.getByRole('button',{name:'돌림판'})).toHaveClass('active')
      await back();await route('/groups/1/lounge',1)
      await userEvent.click(within(await screen.findByRole('navigation',{name:'모바일 파티 메뉴'})).getByRole('link',{name:'캘린더'}))
      await route('/groups/1/calendar',1)
      await userEvent.click(await screen.findByRole('link',{name:'주간 일정'}));await route('/groups/1/schedule/weekly',2)
      await userEvent.click(await screen.findByRole('link',{name:'반복 일정'}));await route('/groups/1/schedule/weekly?mode=repeating',2)
      expect(screen.getByRole('link',{name:'반복 일정'})).toHaveAttribute('aria-current','page')
      await back();await route('/groups/1/calendar',1)
      await back();await route('/groups/1',0)
      await userEvent.click(await screen.findByRole('link',{name:'전체 모임'}))
      await route('/groups/1?view=recruitment',1)
      await back();await route('/groups/1',0)
    }finally{view.unmount();router.dispose();window.history.replaceState(null,'',before)}
  },30000)
  it.each([{agent:'Android Chrome/144',standalone:false},{agent:'iPhone Safari',standalone:true},{agent:'Windows Chrome',standalone:true}])(
    '일반 모바일·iOS PWA·PC에서는 주요 탭을 방문 기록에 남긴다 (%s)',async({agent,standalone})=>{
      vi.spyOn(navigator,'userAgent','get').mockReturnValue(agent)
      vi.stubGlobal('matchMedia',(query:string)=>({matches:standalone&&query==='(display-mode: standalone)',addEventListener:vi.fn(),removeEventListener:vi.fn()}))
      const {router}=setup('/groups/1')
      const nav=await screen.findByRole('navigation',{name:'모바일 파티 메뉴'})
      await userEvent.click(within(nav).getByRole('link',{name:'게시판'}))
      await userEvent.click(within(nav).getByRole('link',{name:'라운지'}))
      expect(router.state.historyAction).toBe('PUSH')
      await act(async()=>{await router.navigate(-1)})
      expect(router.state.location.pathname).toBe('/groups/1/posts')
    })

  it.each([undefined, 'account:1', 'account:2', 'guest:10'])('알림 메시지의 수신 범위(%s)를 확인하고 Router로 이동한다', async scope => {
    const original = Object.getOwnPropertyDescriptor(navigator,'serviceWorker')
    const handlers=new Set<(event: MessageEvent)=>void>()
    const serviceWorker={
      addEventListener:vi.fn((_type:string,callback:(event:MessageEvent)=>void)=>handlers.add(callback)),
      removeEventListener:vi.fn((_type:string,callback:(event:MessageEvent)=>void)=>handlers.delete(callback))
    }
    Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:serviceWorker})
    try {
      const {router}=setup('/groups/1/help', { account: scope !== 'guest:10' })
      await screen.findByRole('navigation',{name:'모바일 파티 메뉴'})
      expect(handlers.size).toBeGreaterThan(0)
      const ack=vi.fn()
      await act(async()=>{
        handlers.forEach(handler=>handler({
          data:{type:'partysync:notification-navigation',path:'/groups/1/posts',scope},
          ports:[{postMessage:ack}]
        } as unknown as MessageEvent))
      })
      const matches = scope !== 'account:2'
      await waitFor(()=>expect(router.state.location.pathname).toBe(matches ? '/groups/1/posts' : '/groups/1/help'))
      expect(ack).toHaveBeenCalledWith(matches ? 'handled' : 'different-scope')
    } finally {
      if(original)Object.defineProperty(navigator,'serviceWorker',original)
      else Reflect.deleteProperty(navigator, 'serviceWorker')
    }
  })

  it('PC 메뉴 순서와 모바일 5탭을 유지하고 실제 관리 화면으로 이동한다', async () => {
    const { router } = setup()
    const desktop = await screen.findByRole('navigation', { name: '파티 메뉴' })
    expect(within(desktop).getAllByRole('link').map(link => link.textContent)).toEqual(expect.arrayContaining(['홈', '캘린더', '게시판', '라운지', '멤버 관리','초대하기','파티 설정']))
    const mobile = screen.getByRole('navigation', { name: '모바일 파티 메뉴' })
    expect(within(mobile).getAllByRole('link').map(link => link.textContent)).toEqual(['홈', '캘린더', '게시판', '라운지', '파티 관리'])
    expect(within(desktop).getByRole('heading', { name: '파티 관리' })).toBeInTheDocument()
    expect(within(desktop).queryByRole('link', { name: '파티 관리' })).not.toBeInTheDocument()
    await userEvent.click(within(mobile).getByRole('link', { name: '파티 관리' }))
    expect(router.state.location.pathname).toBe('/groups/1/manage')
    for (const name of ['멤버 관리', '초대하기', '파티 설정']) expect(within(screen.getByRole('main')).getByRole('link', { name: new RegExp(name) })).toBeInTheDocument()
    await userEvent.click(within(screen.getByRole('main')).getByRole('link', { name: /멤버 관리/ }))
    await screen.findByRole('heading', { name: '멤버 관리' })
    expect(within(desktop).getByRole('link', { name: '멤버 관리' })).toHaveAttribute('aria-current', 'page')
    expect(within(mobile).getByRole('link', { name: '파티 관리' })).toHaveAttribute('aria-current', 'page')
  })
  it('게시글 하위 페이지와 카테고리도 게시판 메뉴를 강조한다', async () => {
    const { router } = setup('/groups/1/posts/new')
    await screen.findByRole('navigation', { name: '파티 메뉴' })
    expect(within(screen.getByRole('navigation', { name: '파티 메뉴' })).getByRole('link', { name: '게시판' })).toHaveAttribute('aria-current', 'page')
    await act(async () => { await router.navigate('/groups/1/categories') })
    expect(within(screen.getByRole('navigation', { name: '모바일 파티 메뉴' })).getByRole('link', { name: '게시판' })).toHaveClass('active')
  })
  it.each(['/', '/login', '/register', '/groups/new', '/join', '/account/groups', '/account'])('전역 %s에는 파티 메뉴가 없다', async path => {
    setup(path)
    await screen.findByRole('link', { name: 'PartySync' })
    expect(screen.queryByRole('navigation', { name: '파티 메뉴' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '모바일 파티 메뉴' })).not.toBeInTheDocument()
  })
  it('프로필은 세 항목만 표시하며 Escape로 닫고 포커스를 복원한다', async () => {
    setup()
    const trigger = await screen.findByRole('button', { name: '프로필 메뉴' })
    await userEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: '프로필' })
    const menu = within(panel).getByRole('navigation', { name: '프로필' })
    expect([...menu.children].map(item => item.textContent)).toEqual(['내 파티', '내 계정', '로그아웃'])
    expect(within(panel).queryByText('알림함')).not.toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })
  it('모바일은 바텀시트이며 Tab 순환과 바깥 클릭 닫기를 지원한다', async () => {
    setup('/groups/1/help', { mobile: true })
    await userEvent.click(await screen.findByRole('button', { name: '프로필 메뉴' }))
    const panel = screen.getByRole('dialog', { name: '프로필' })
    expect(panel).toHaveClass('bottom-sheet')
    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')
    expect(within(panel).getByRole('button', { name: '로그아웃' })).toHaveFocus()
    await userEvent.tab()
    expect(within(panel).getByRole('button', { name: '프로필 닫기' })).toHaveFocus()
    await userEvent.click(panel.parentElement!)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('파티 선택에 현재·기본·닉네임·역할·비회원을 표시하고 전환해도 기본값을 보존한다', async () => {
    writeDefaultParty(1, 1)
    const { router } = setup('/groups/1/help', { guest: true })
    await userEvent.click(await screen.findByRole('button', { name: /현재 파티.*파티 선택/ }))
    const panel = screen.getByRole('dialog', { name: '파티 선택' })
    expect(panel).toHaveClass('dropdown-panel')
    const current = await within(panel).findByRole('button', { name: /주말 레이드 파티/ })
    expect(current).toHaveAttribute('aria-current', 'true')
    expect(current).toHaveTextContent('레온 · 파티장')
    expect(current).toHaveTextContent('기본 파티')
    expect(await within(panel).findByText(/비회원 참여/)).toBeInTheDocument()
    expect(within(panel).getByRole('link', { name: '새 파티 만들기' })).toHaveAttribute('href', '/groups/new')
    expect(within(panel).getByRole('link', { name: '전체 파티 관리' })).toHaveAttribute('href', '/account/groups')
    await userEvent.click(within(panel).getByRole('button', { name: /스터디 파티/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/groups/2'))
    expect(readDefaultParty(1)).toBe(1)
    expect(readSessions().some(session => session.groupId === 3 && !session.accountUserId)).toBe(true)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('파티 전환 실패는 현재 화면·기본값을 보존하고 재시도할 수 있다', async () => {
    writeDefaultParty(1, 1)
    const { router } = setup('/groups/1/help', { entryFails: true, mobile: true })
    await userEvent.click(await screen.findByRole('button', { name: /현재 파티.*파티 선택/ }))
    const panel = screen.getByRole('dialog', { name: '파티 선택' })
    expect(panel).toHaveClass('bottom-sheet')
    await userEvent.click(await within(panel).findByRole('button', { name: /스터디 파티/ }))
    await within(panel).findByRole('alert')
    expect(router.state.location.pathname).toBe('/groups/1/help')
    expect(readDefaultParty(1)).toBe(1)
    expect(within(panel).getByRole('button', { name: /스터디 파티/ })).toBeEnabled()
  })
  it('비회원 프로필 로그아웃은 참여 정보 삭제를 실행하지 않는다', async () => {
    const { fetch } = setup('/groups/1/help', { account: false })
    await userEvent.click(await screen.findByRole('button', { name: '프로필 메뉴' }))
    const panel = screen.getByRole('dialog', { name: '프로필' })
    expect(within(panel).getByRole('button', { name: '로그아웃' })).toBeDisabled()
    expect(panel).toHaveTextContent('비회원 참여 정보는 유지')
    expect(readSessions()).toHaveLength(1)
    expect(fetch.mock.calls.some(([url]) => url.includes('/auth/logout'))).toBe(false)
  })
  it('계정 프로필 로그아웃은 비회원 파티와 기본 설정을 지우지 않는다', async () => {
    writeDefaultParty(2, 1)
    const { router } = setup('/groups/1/help', { guest: true })
    await userEvent.click(await screen.findByRole('button', { name: '프로필 메뉴' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '로그아웃' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(readAccount()).toBeNull()
    expect(readSessions().map(session => session.groupId)).toEqual([3])
    expect(readDefaultParty(1)).toBe(2)
  })
  it('로그아웃 실패 시 인증을 보존한다', async () => {
    setup('/groups/1/help', { logoutFails: true })
    await userEvent.click(await screen.findByRole('button', { name: '프로필 메뉴' }))
    const panel = screen.getByRole('dialog')
    await userEvent.click(within(panel).getByRole('button', { name: '로그아웃' }))
    await within(panel).findByRole('alert')
    expect(readAccount()?.user.userId).toBe(1)
  })
  it('내 계정과 내 파티에서 그룹 세션 종료를 표시하지 않는다', async () => {
    const { router } = setup('/account')
    await screen.findByRole('heading', { name: '내 계정' })
    expect(screen.queryByRole('heading', { name: '계정에 연결된 파티' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '비밀번호 변경' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '비밀번호 변경' })).toBeInTheDocument()
    await act(async () => { await router.navigate('/account/groups') })
    await screen.findByRole('heading', { name: '내 파티' })
    await screen.findByText('주말 레이드 파티')
    expect(screen.queryByRole('button', { name: '그룹 세션 로그아웃' })).not.toBeInTheDocument()
    expect(readAccount()?.user.userId).toBe(1)
    expect(screen.getByText('주말 레이드 파티')).toBeInTheDocument()
  })
  it('PC 종 아이콘은 최근 알림 팝오버와 전체 알림함을 연다', async () => {
    setup()
    await userEvent.click(await screen.findByRole('button', { name: '알림함' }))
    await screen.findByRole('dialog', { name: '최근 알림' })
    expect(await screen.findByText('아직 알림이 없어요')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: '전체 알림함 보기' }))
    await screen.findByRole('heading', { name: '알림함' })
  })
  it('일반 멤버의 초대 페이지는 초대 API를 호출하지 않는다', async () => {
    const { fetch } = setup('/groups/1/invite', { owner: false })
    await screen.findByText('초대 링크와 코드는 파티장만 확인할 수 있습니다.')
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/invite'))).toBe(false)
  })
  it('비회원 파티 연결 응답이 로그아웃 뒤 도착해도 이전 계정 세션을 다시 저장하지 않는다', async () => {
    let release!: (value: Response) => void
    const claim = new Promise<Response>(resolve => { release = resolve })
    const { fetch } = setup('/account/groups', { guest: true, claim })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await userEvent.click(await screen.findByRole('button', { name: '계정에 연결하기' }))
    await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.endsWith('/memberships/claim'))).toBe(true))
    await userEvent.click(screen.getByRole('button', { name: '프로필 메뉴' }))
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '로그아웃' }))
    await screen.findByRole('heading', { name: '로그인' })
    await act(async () => { release(json({ group: { groupId: 3, name: '프로젝트 협업 파티', memberCount: 1, description: '', createdAt: '' },
      member: { memberId: 30, nickname: '레인', role: 'MEMBER', joinedAt: '' }, memberAccessToken: memberToken(3), expiresAt: expiry })) })
    expect(readAccount()).toBeNull()
    expect(readSessions().every(session => !session.accountUserId)).toBe(true)
    expect(readSessions()[0].token).toBe(guestToken)
  })
})

it('App.tsx 전체 라우트가 명시된 뒤로가기 계층 계약에 포함된다',()=>{
  const root='/groups/1'
  const contract:Record<string,string[]|null>={
    '/':['/'], '/launch':null,
    '/service-info':['/','/service-info'],
    '/legal/privacy':['/','/service-info','/legal/privacy'],
    '/legal/terms':['/','/service-info','/legal/terms'],
    '/legal/community':['/','/service-info','/legal/community'],
    '/help':['/','/service-info','/help'],
    '/support':['/','/support'],
    '/support/new':['/','/support','/support/new'],
    '/support/report':['/','/support','/support/report'],
    '/support/:id':['/','/support','/support/9'],
    '/admin':['/','/admin'],
    '/admin/tickets':['/','/admin','/admin/tickets'],
    '/admin/notices':['/','/admin','/admin/notices'],
    '/admin/audit':['/','/admin','/admin/audit'],
    '/admin/members':['/','/admin','/admin/members'],
    '/admin/appeals':['/','/admin','/admin/members','/admin/appeals'],
    '/restricted':['/','/restricted'],
    '/login':['/','/login'],
    '/register':['/','/register'],
    '/recover':['/','/login','/recover'],
    '/account/recovery':['/','/account','/account/recovery'],
    '/account/recovery/issued':['/','/account','/account/recovery','/account/recovery/issued'],
    '/account/recovery/welcome':['/','/account','/account/recovery/welcome'],
    '/account':['/','/account'],
    '/account/groups':['/','/account/groups'],
    '/notifications':['/','/notifications'],
    '/notification-settings':['/','/notifications','/notification-settings'],
    '/groups/new':['/','/account/groups','/groups/new'],
    '/join':['/','/join'],
    '/join/:inviteCode':['/','/join/abc'],
    '/groups/:groupId':[root],
    '/groups/:groupId/calendar':[root,root+'/calendar'],
    '/groups/:groupId/schedule/weekly':[root,root+'/calendar',root+'/schedule/weekly'],
    '/groups/:groupId/recruitments/new':[root,root+'/recruitments/new'],
    '/groups/:groupId/recruitments/:id/edit':[root,root+'/recruitments/9',root+'/recruitments/9/edit'],
    '/groups/:groupId/recruitments/:id':[root,root+'/recruitments/9'],
    '/groups/:groupId/lounge':[root,root+'/lounge'],
    '/groups/:groupId/posts':[root,root+'/posts'],
    '/groups/:groupId/posts/new':[root,root+'/posts',root+'/posts/new'],
    '/groups/:groupId/posts/polls/new':[root,root+'/posts',root+'/posts/polls/new'],
    '/groups/:groupId/posts/:postId':[root,root+'/posts',root+'/posts/9'],
    '/groups/:groupId/posts/:postId/edit':[root,root+'/posts',root+'/posts/9',root+'/posts/9/edit'],
    '/groups/:groupId/categories':[root,root+'/posts',root+'/categories'],
    '/groups/:groupId/manage':[root,root+'/manage'],
    '/groups/:groupId/members':[root,root+'/manage',root+'/members'],
    '/groups/:groupId/invite':[root,root+'/manage',root+'/invite'],
    '/groups/:groupId/settings':[root,root+'/manage',root+'/settings'],
    '/groups/:groupId/discord':[root,root+'/manage',root+'/discord'],
    '/groups/:groupId/help':[root,root+'/manage',root+'/help'],
    '/groups/:groupId/report':[root,root+'/report'],
    '/groups/:groupId/notifications':[root,root+'/notifications'],
    '/groups/:groupId/notification-settings':[root,root+'/notifications',root+'/notification-settings'],
    '*':['/','/not-found-example'],
  }
  const flatten=(rows:RouteObject[]):string[]=>rows.flatMap(row=>[...(row.path?[row.path]:[]),...flatten(row.children??[])])
  expect(flatten(routes).sort()).toEqual(Object.keys(contract).sort())
  for(const [pattern,chain] of Object.entries(contract)){
    const path=pattern==='*'?'/not-found-example':pattern.replace(':groupId','1').replace(':postId','9').replace(':id','9').replace(':inviteCode','abc')
    expect(partyRouteChain(path,null),pattern).toEqual(chain)
  }
})
