import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../App'
import { AuthProvider } from '../features/member/Auth'
import { readSessions, writeSessions, STORAGE_KEY, ACCOUNT_MEMBERS_KEY } from '../features/member/storage'
import { readAccount, storeAccount, ACCOUNT_KEY } from '../features/account/accountStorage'
import { accountReturnTo, invitationReturnTo } from '../utils/accountNavigation'
import { ACCOUNT_INVALID, ApiError, errorMessage } from '../api/client'
import { passwordLengthMessage, validPassword } from '../utils/accountInput'

it('일반 및 관리자 비밀번호 오류 구분과 Unicode 바이트 경계를 유지한다', () => {
  expect(errorMessage(new ApiError(400, 'INVALID_PASSWORD', passwordLengthMessage(6)))).toBe(passwordLengthMessage(6))
  expect(errorMessage(new ApiError(400, 'INVALID_PASSWORD', passwordLengthMessage(12)))).toBe(passwordLengthMessage(12))
  expect(validPassword('a'.repeat(5))).toBe(false)
  expect(validPassword('a'.repeat(6))).toBe(true)
  expect(validPassword('한'.repeat(24))).toBe(true)
  expect(validPassword('한'.repeat(25))).toBe(false)
  expect(validPassword('😀'.repeat(3))).toBe(true)
  expect(validPassword('e\u0301'.repeat(3))).toBe(true)
})

const accountToken = 'u_' + 'A'.repeat(43), memberToken = 'm_' + 'C'.repeat(43), guestToken = 'G'.repeat(43)
const user = { userId: 1, loginId: 'raidmaster', createdAt: '2026-11-15T10:00:00' }
const expiry = '2030-11-15T10:00:00Z'
const membership = { group: { groupId: 1, name: '원래 파티', description: '', memberCount: 1, createdAt: '' }, member: { memberId: 10, nickname: '원래 닉네임', role: 'OWNER', joinedAt: '' }, memberAccessToken: memberToken, expiresAt: expiry }
const guest = { groupId: 1, name: '원래 파티', token: guestToken, revision: 'guest' }
async function acceptNecessaryPolicy() {
  await userEvent.click(screen.getByRole('checkbox', { name: /만 14세 이상/ }))
  await userEvent.click(screen.getByRole('checkbox', { name: /서비스 이용약관/ }))
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
function seedAccount() { storeAccount({ token: accountToken, user, revision: 'account-one', expiresAt: expiry }) }
function setup(path: string, options: { restore?: boolean; restoreFailure?: number; resume?: boolean; failLogin?: boolean; expireAccount?: boolean; failClaim?: boolean; failLogout?: boolean; failEntry?: boolean; groupsEmpty?: boolean; passwordFailure?: boolean; deleteFailure?: boolean; joinConflictOnce?: boolean; recoveryExhausted?: boolean } = {}) {
  let claimed = false, signedOut = false
  let joinAttempts = 0
  let pushSubscribed = false
  const fetch = vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
    if (url.endsWith('/auth/refresh')) return options.restoreFailure ? json({}, options.restoreFailure) : options.restore ? json({ user, accountAccessToken: accountToken, expiresAt: expiry }) : json({ code: 'UNAUTHORIZED' }, 401)
    if (url.includes('/auth/')) url = url.split('?')[0]
    if (url.includes('/auth/') && init.method !== 'POST') throw new Error('Expected POST authentication request')
    if (url.endsWith('/auth/login') || url.endsWith('/auth/register')) return options.failLogin ? json({ code: 'UNAUTHORIZED' }, 401) : json({ user, accountAccessToken: accountToken, expiresAt: expiry }, url.endsWith('register') ? 201 : 200)
    if (url.endsWith('/account/recovery-codes')) return init.method==='POST'
      ? json({ codes:Array.from({length:8},(_,i)=>'0000-0000-0000-0000-0000-0000-0000-000'+i) })
      : json({ issued:true,available:options.recoveryExhausted?0:8,total:8,codes:Array.from({length:8},(_,i)=>({number:i+1,used:!!options.recoveryExhausted})) })
    if (url.endsWith('/auth/recovery/reset')) return new Response(null,{status:204})
    if (url.endsWith('/account/password')) return options.passwordFailure ? json({ code: 'CURRENT_PASSWORD_INVALID' }, 400) : new Response(null, { status: 204 })
    if (url.endsWith('/account') && init.method==='DELETE') {
      if(options.deleteFailure) return json({code:'OWNER_TRANSFER_REQUIRED'},409)
      signedOut=true;return new Response(null,{status:204})
    }
    if (url.endsWith('/account/me')) return options.expireAccount || signedOut ? json({ code: 'UNAUTHORIZED' }, 401) : json(user)
    if (url.endsWith('/account/groups')) return json(options.groupsEmpty && !claimed ? [] : [{ groupId: 1, groupName: '원래 파티', memberId: 10, nickname: '원래 닉네임', role: 'OWNER', joinedAt: '' }])
    if (url.endsWith('/account/invite/session')) return options.resume ? json(membership) : json({ code: 'MEMBERSHIP_NOT_FOUND' }, 404)
    if (url.endsWith('/push/configuration')) return json({ enabled: true, publicKey: btoa(String.fromCharCode(4) + '\0'.repeat(64)).replace(/=/g, '') })
    if (url.endsWith('/push/status')) return json({ subscribed: pushSubscribed })
    if (url.endsWith('/push/preferences') || url.endsWith('/push/events')) return json([])
    if (url.endsWith('/push/quiet-hours')) return json({enabled:false,start:'22:00',end:'08:00'})
    if (url.endsWith('/push/subscription') && init.method === 'PUT') { pushSubscribed = true; return new Response(null, { status: 204 }) }
    if (url.endsWith('/account/groups/join')) { joinAttempts++; return options.joinConflictOnce && joinAttempts === 1 ? json({ code: 'NICKNAME_CONFLICT' }, 409) : json(membership, 201) }
    if (url.endsWith('/memberships/claim')) { if (options.failClaim) return json({ code: 'MEMBERSHIP_CONFLICT' }, 409); claimed = true; return json(membership) }
    if (url.endsWith('/account/groups/1/session')) return options.failEntry ? json({ code: 'UNAUTHORIZED' }, 401) : json(membership)
    if (url.endsWith('/auth/logout')) { if (options.failLogout) return json({}, 500); signedOut = true; return new Response(null, { status: 204 }) }
    if (url.endsWith('/members/me/session/logout')) return new Response(null, { status: 204 })
    if (url.endsWith('/groups')) return json({ ...membership, inviteCode: 'I'.repeat(43) }, 201)
    if (url.endsWith('/groups/join')) return json({ ...membership, memberAccessToken: guestToken, inviteCode: 'I'.repeat(43) }, 201)
    if (url.endsWith('/members/me')) return json({ memberId: 10, groupId: 1, nickname: '원래 닉네임', role: 'OWNER' })
    if (url.includes('/notifications/unread-count')) return json({ count: 0 })
    if (url.includes('/notifications?')) return json({ content: [], page: 0, size: 5, totalElements: 0, totalPages: 0, hasNext: false })
    if (url.includes('/posts?')) return json({ content: [], page: 0, size: 5, totalElements: 0, totalPages: 0, hasNext: false })
    if (url.endsWith('/members')) return json([{ ...membership.member }])
    if (url.includes('common-availability') || url.includes('/availability?')) return json({ groupId: 1, days: [] })
    return json(membership.group)
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<QueryClientProvider client={client}><AuthProvider><RouterProvider router={router} /></AuthProvider></QueryClientProvider>)
  return { fetch, router, client }
}

describe('계정 등록과 로그인', () => {
  async function fillInvitation() {
    await userEvent.type(await screen.findByLabelText(/내 닉네임/), '참여자')
    await userEvent.type(screen.getByLabelText('로그인 ID'), 'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호', { exact: true }), 'safe-password-123')
  }
  it('초대 가입이 끝나 파티에 입장하면 수신 여부를 묻고 동의 시 해당 파티 알림을 켠다', async () => {
    let subscription: { endpoint: string; toJSON: () => unknown } | null = null
    const registration = { active: {}, pushManager: {
      getSubscription: async () => subscription,
      subscribe: vi.fn(async () => {
        subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/invited-device', toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/invited-device', keys: { p256dh: 'public', auth: 'auth' } }) }
        return subscription
      }),
    } }
    const nav = { userAgent: navigator.userAgent, platform: navigator.platform, maxTouchPoints: 0,
      serviceWorker: { getRegistration: async () => registration, register: async () => registration } }
    vi.stubGlobal('navigator', nav)
    vi.stubGlobal('PushManager', class {})
    const requestPermission = vi.fn(async () => 'granted')
    vi.stubGlobal('Notification', { requestPermission, permission: 'default' })
    const { fetch, router } = setup('/join/invitation')
    await fillInvitation()
    await userEvent.click(screen.getByRole('button', { name: '로그인하고 파티 참여하기' }))
    await screen.findByRole('dialog', { name: '원래 파티의 파티 알림을 받을까요?' })
    expect(router.state.location.pathname).toBe('/groups/1')
    expect(requestPermission).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: '알림 받기' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: '알림함' }))
    await userEvent.click(screen.getByRole('link', { name: '알림 설정' }))
    await screen.findByRole('button', { name: '이 파티 알림 끄기' })
    expect(requestPermission).toHaveBeenCalledOnce()
    expect(fetch.mock.calls.find(([url, init]) => url.endsWith('/push/subscription') && init.method === 'PUT')![1].headers.Authorization).toBe(`Bearer ${memberToken}`)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
  it('초대 링크는 기존 계정 로그인 후 계정으로 파티에 바로 참여한다', async () => {
    const { fetch } = setup('/join/invitation')
    await fillInvitation()
    await userEvent.click(screen.getByRole('button', { name: '로그인하고 파티 참여하기' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(readSessions()[0]).toMatchObject({ token: memberToken, accountUserId: 1 })
    expect(fetch.mock.calls.filter(c => c[0].includes('/auth/login'))).toHaveLength(1)
    const joined = fetch.mock.calls.find(c => c[0].endsWith('/account/groups/join'))!
    expect(JSON.parse(joined[1].body)).toEqual({ inviteCode: 'invitation', nickname: '참여자' })
    expect(joined[1].headers.Authorization).toBe(`Bearer ${accountToken}`)
    expect(fetch.mock.calls.some(c => c[0] === '/api/groups/join' || c[0].endsWith('/memberships/claim'))).toBe(false)
  })
  it('로그인 후 닉네임 충돌 시 다시 로그인하지 않고 닉네임만 고쳐 재시도한다', async () => {
    const { fetch } = setup('/join/invitation', { joinConflictOnce: true })
    await fillInvitation()
    await userEvent.click(screen.getByRole('button', { name: '로그인하고 파티 참여하기' }))
    await screen.findByText(/이미 사용 중인 닉네임/)
    expect(screen.getByLabelText(/내 닉네임/)).toHaveValue('참여자')
    expect(screen.queryByLabelText('비밀번호', { exact: true })).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText(/내 닉네임/), '2')
    await userEvent.click(screen.getByRole('button', { name: '파티 참여하기' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(fetch.mock.calls.filter(c => c[0].includes('/auth/login'))).toHaveLength(1)
    expect(fetch.mock.calls.filter(c => c[0].endsWith('/account/groups/join'))).toHaveLength(2)
  })
  it('파티 가입은 초대 정보, 참여 방식, 로그인 정보를 단계별로 표시한다', async () => {
    setup('/join/invitation')
    expect(await screen.findByRole('heading', { name: '초대 정보' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '참여 방식' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '계정 로그인' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: '참여 방식 선택' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '회원' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: '비회원' }))
    expect(screen.getByRole('heading', { name: '비회원 참여 확인' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '계정 로그인' })).not.toBeInTheDocument()
  })
  it('비회원 참여는 별도로 선택해야 하며 복구 불가 경고를 표시한다', async () => {
    setup('/join/invitation')
    expect(await screen.findByLabelText('로그인 ID')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '비회원' }))
    expect(screen.queryByLabelText('로그인 ID')).not.toBeInTheDocument()
    expect(screen.getByRole('note')).toHaveTextContent('일회용 사용자')
    expect(screen.getByRole('note')).toHaveTextContent('다시 파티에 들어오지 못할 수')
    await userEvent.click(screen.getByRole('button', { name: '회원' }))
    expect(screen.getByLabelText('로그인 ID')).toBeInTheDocument()
  })
  it('로그인한 브라우저에서 비회원 참여를 선택해도 서버에 현재 계정 자격을 전달한다', async () => {
    seedAccount()
    const { fetch } = setup('/join/invitation')
    await userEvent.click(await screen.findByRole('button', { name: '비회원' }))
    await userEvent.type(screen.getByLabelText(/내 닉네임/), '게스트 참여자')
    await acceptNecessaryPolicy()
    await userEvent.click(screen.getByRole('button', { name: '비회원으로 파티 참여하기' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    const joined = fetch.mock.calls.find(([url]) => url === '/api/groups/join')
    expect(joined?.[1].headers.Authorization).toBe(`Bearer ${accountToken}`)
    expect(readSessions()[0]).toMatchObject({ token: guestToken })
  })
  it('기존 계정 로그인 링크는 초대 주소를 유지한다', async () => {
    const { router } = setup('/join/invitation', { resume: true })
    await userEvent.click(await screen.findByRole('link', { name: '기존 파티로 로그인' }))
    await userEvent.type(await screen.findByLabelText('로그인 ID'), 'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호'), 'safe-password-123')
    await userEvent.click(screen.getByRole('button', { name: '로그인' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(router.state.location.pathname).toBe('/groups/1')
  })
  it('탭 인증이 없어도 HttpOnly 쿠키 갱신으로 계정을 복원한다', async () => {
    const { fetch } = setup('/account', { restore: true })
    await screen.findByRole('heading', { name: '내 계정' })
    expect(readAccount()?.user.userId).toBe(1)
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull()
    expect(fetch.mock.calls.filter(c => c[0].endsWith('/auth/refresh'))).toHaveLength(1)
  })
  it('초대 링크에서 계정을 복원한 뒤 기존 멤버로 이동하며 새 가입을 하지 않는다', async () => {
    const { fetch, router } = setup('/join/known-code', { restore: true, resume: true })
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(router.state.location.pathname).toBe('/groups/1')
    expect(readSessions()[0].accountUserId).toBe(1)
    expect(fetch.mock.calls.some(c => c[0].endsWith('/groups/join'))).toBe(false)
  })
  it('쿠키 갱신 서버 장애는 재시도를 안내한다', async () => {
    setup('/account', { restoreFailure: 503 })
    await screen.findByRole('alert')
    expect(screen.queryByRole('heading', { name: '계정 로그인이 필요해요' })).not.toBeInTheDocument()
  })
  it('비밀번호 확인·바이트 길이를 검증하고 잘못된 요청을 전송하지 않는다', async () => {
    const { fetch } = setup('/register')
    await userEvent.type(await screen.findByLabelText('로그인 ID'), 'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호', { exact: true }), '가'.repeat(25))
    await userEvent.type(screen.getByLabelText('비밀번호 확인'), 'different-password')
    await acceptNecessaryPolicy()
    await userEvent.click(screen.getByRole('button', { name: '회원가입' }))
    expect(screen.getByRole('alert')).toHaveTextContent('72바이트')
    expect(fetch.mock.calls.some(c => c[0].includes('/auth/register'))).toBe(false)
  })
  it('등록 후 계정 정보만 보관하고 비회원 연결을 안내한다', async () => {
    writeSessions([guest]); const { fetch, router } = setup('/register', { groupsEmpty: true })
    await userEvent.type(await screen.findByLabelText('로그인 ID'), 'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호', { exact: true }), 'safe-password-123')
    await userEvent.type(screen.getByLabelText('비밀번호 확인'), 'safe-password-123')
    await acceptNecessaryPolicy()
    await userEvent.click(screen.getByRole('button', { name: '회원가입' }))
    await screen.findByRole('heading', { name: '회원가입이 완료되었습니다' })
    await userEvent.click(screen.getByRole('button', { name: /복구 코드 (확인|발급)하기/ }))
    await screen.findByRole('heading', { name: /복구 코드 보관/ })
    await userEvent.click(screen.getByLabelText('복구 코드를 안전한 곳에 저장했습니다.'))
    await userEvent.click(screen.getByRole('button',{name:'저장 확인 후 계속'}))
    await screen.findByRole('heading', { name: '내 파티' })
    expect(router.state.location.pathname).toBe('/account/groups')
    expect(await screen.findByRole('button', { name: '계정에 연결하기' })).toBeInTheDocument()
    expect(readAccount()?.user.loginId).toBe('raidmaster')
    expect(localStorage.getItem(ACCOUNT_KEY)).toBeNull()
    expect(sessionStorage.getItem(ACCOUNT_KEY)).not.toContain('safe-password-123')
    const request = fetch.mock.calls.find(c => c[0].includes('/auth/register'))!
    expect(request[1].headers.Authorization).toBeUndefined()
  })
  it('로그인 성공 후 그룹 목록을 조회한다', async () => {
    setup('/login')
    await userEvent.type(await screen.findByLabelText('로그인 ID'), 'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호'), 'safe-password-123')
    await userEvent.click(screen.getByRole('button', { name: '로그인' }))
    await screen.findByText('닉네임 원래 닉네임')
  })
  it('로그인 실패 시 계정을 저장하지 않고 아이디를 보존한다', async () => {
    setup('/login', { failLogin: true })
    await userEvent.type(await screen.findByLabelText('로그인 ID'), 'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호'), 'safe-password-123')
    await userEvent.click(screen.getByRole('button', { name: '로그인' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('alert')).toHaveTextContent('아이디 또는 비밀번호를 확인')
    expect(readAccount()).toBeNull(); expect(await screen.findByLabelText('로그인 ID')).toHaveValue('raidmaster')
  })
})

describe('계정 그룹 복구와 안전한 토큰 전환', () => {
  it('새 브라우저처럼 멤버 토큰 없이 계정만 복원해 같은 멤버로 입장한다', async () => {
    seedAccount(); const { fetch } = setup('/account/groups')
    await userEvent.click(await screen.findByRole('button', { name: '파티 입장' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(readSessions()[0]).toMatchObject({ token: memberToken, accountUserId: 1, expiresAt: expiry })
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain(memberToken)
    expect(sessionStorage.getItem(ACCOUNT_MEMBERS_KEY)).toContain(memberToken)
    const entry = fetch.mock.calls.find(c => c[0].endsWith('/account/groups/1/session'))!
    expect(entry[1].headers.Authorization).toBe('Bearer ' + accountToken)
    const details = fetch.mock.calls.find(c => c[0].endsWith('/groups/1'))!
    expect(details[1].headers.Authorization).toBe('Bearer ' + memberToken)
    expect(fetch.mock.calls.some(c => c[0].includes(accountToken) || c[0].includes(memberToken))).toBe(false)
  })
  it('확인 후 비회원 토큰을 연결하고 같은 그룹의 신규 토큰으로 교체한다', async () => {
    seedAccount(); writeSessions([guest]); const { fetch } = setup('/account/groups', { groupsEmpty: true })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await userEvent.click(await screen.findByRole('button', { name: '계정에 연결하기' }))
    await waitFor(() => expect(readSessions()[0].token).toBe(memberToken))
    expect(readSessions()).toHaveLength(1)
    expect(localStorage.getItem(STORAGE_KEY)).not.toContain(guestToken)
    expect(JSON.parse(fetch.mock.calls.find(c => c[0].endsWith('/memberships/claim'))![1].body)).toEqual({ memberAccessToken: guestToken })
    expect(await screen.findByText('닉네임 원래 닉네임')).toBeInTheDocument()
  })
  it('연결 실패 시 기존 비회원 참여 정보를 유지하고 재시도할 수 있다', async () => {
    seedAccount(); writeSessions([guest]); setup('/account/groups', { failClaim: true, groupsEmpty: true })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await userEvent.click(await screen.findByRole('button', { name: '계정에 연결하기' }))
    await screen.findByRole('alert')
    expect(readSessions()[0].token).toBe(guestToken)
    expect(screen.getByRole('button', { name: '계정에 연결하기' })).toBeEnabled()
  })
  it('계정 로그아웃은 서버를 호출하고 해당 계정 캐시·세션만 지운다', async () => {
    seedAccount(); writeSessions([{ ...guest, token: memberToken, accountUserId: 1 }, { ...guest, groupId: 2, name: '비회원 파티' }])
    const { fetch, client } = setup('/account')
    client.setQueryData(['group', 1, 'private-board'], { secret: 'previous account data' })
    await userEvent.click(await screen.findByRole('button', { name: '이 기기 로그아웃' }))
    await screen.findByRole('heading', { name: '로그인' })
    expect(fetch.mock.calls.some(c => c[0].endsWith('/auth/logout') && c[1].method === 'POST')).toBe(true)
    expect(readAccount()).toBeNull(); expect(readSessions().map(s => s.groupId)).toEqual([2])
    expect(client.getQueryData(['group', 1, 'private-board'])).toBeUndefined()
  })
  it('로그아웃 서버 오류 시 로그아웃 성공으로 처리하지 않는다', async () => {
    seedAccount(); setup('/account', { failLogout: true })
    await userEvent.click(await screen.findByRole('button', { name: '이 기기 로그아웃' }))
    await screen.findByRole('alert')
    expect(readAccount()).not.toBeNull()
  })
  it('계정 만료 시 계정 멤버 세션을 정리하고 비회원 정보는 보존한다', async () => {
    seedAccount(); writeSessions([{ ...guest, token: memberToken, accountUserId: 1 }, { ...guest, groupId: 2 }])
    setup('/account', { expireAccount: true })
    await screen.findByRole('heading', { name: '계정 로그인이 필요해요' })
    expect(readAccount()).toBeNull(); expect(readSessions().map(s => s.groupId)).toEqual([2])
  })
  it('그룹 세션 재발급 중 계정 만료도 안전하게 정리한다', async () => {
    seedAccount(); setup('/account/groups', { failEntry: true })
    await userEvent.click(await screen.findByRole('button', { name: '파티 입장' }))
    await screen.findByRole('alert')
    expect(readAccount()).toBeNull()
    expect(readSessions()).toEqual([])
  })
  it('이미 교체된 계정의 늦은 401은 현재 인증을 지우지 않는다', async () => {
    seedAccount(); setup('/account/groups')
    await screen.findByRole('button', { name: '파티 입장' })
    await act(async () => { window.dispatchEvent(new CustomEvent(ACCOUNT_INVALID, { detail: { token: 'u_' + 'Z'.repeat(43) } })) })
    expect(readAccount()?.token).toBe(accountToken)
  })
  it('로그인 상태의 새 파티는 계정 인증으로 생성하고 추가 연결을 요구하지 않는다', async () => {
    seedAccount(); const { fetch } = setup('/groups/new')
    await waitFor(() => expect(fetch.mock.calls.some(c => c[0].endsWith('/account/me'))).toBe(true))
    await userEvent.type(await screen.findByLabelText(/파티 이름/), '새 파티')
    await userEvent.type(screen.getByLabelText(/내 닉네임/), '파티장')
    await userEvent.click(screen.getByRole('button', { name: '파티 만들기' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(readSessions()[0].accountUserId).toBe(1)
    expect(fetch.mock.calls.find(c => c[0].endsWith('/groups'))![1].headers.Authorization).toBe('Bearer '+accountToken)
    expect(fetch.mock.calls.some(c => c[0].endsWith('/memberships/claim'))).toBe(false)
  })
  it('회원 파티 생성은 과거의 비회원 자동 연결 실패 조건에 영향받지 않는다', async () => {
    seedAccount(); const {fetch}=setup('/groups/new', { failClaim: true })
    await userEvent.type(await screen.findByLabelText(/파티 이름/), '새 파티')
    await userEvent.type(screen.getByLabelText(/내 닉네임/), '파티장')
    await userEvent.click(screen.getByRole('button', { name: '파티 만들기' }))
    await screen.findByRole('heading', { name: '원래 파티' })
    expect(readSessions()[0].accountUserId).toBe(1)
    expect(fetch.mock.calls.some(c => c[0].endsWith('/memberships/claim'))).toBe(false)
  })
})


describe('비밀번호 변경과 초대 복원', () => {
  it('회원가입은 로그인 유지 없이 비영속 세션을 요청한다', async () => {
    const {fetch}=setup('/register')
    await screen.findByLabelText('로그인 ID')
    expect(screen.queryByLabelText('로그인 유지')).not.toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('로그인 ID'),'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호',{exact:true}),'safe-password-123')
    await userEvent.type(screen.getByLabelText('비밀번호 확인'),'safe-password-123')
    await acceptNecessaryPolicy()
    await userEvent.click(screen.getByRole('button',{name:'회원가입'}))
    await screen.findByRole('heading',{name:'회원가입이 완료되었습니다'})
    await userEvent.click(screen.getByRole('button',{name:/복구 코드 (확인|발급)하기/}))
    await screen.findByRole('heading',{name:/복구 코드 (보관|발급)/})
    expect(fetch.mock.calls.find(c=>c[0].includes('/auth/register'))![0]).toContain('rememberMe=false')
  })
  it('로그인 화면에서만 로그인 유지 선택을 요청에 반영한다', async () => {
    const {fetch}=setup('/login')
    await userEvent.click(await screen.findByLabelText('로그인 유지'))
    await userEvent.type(screen.getByLabelText('로그인 ID'),'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호'),'safe-password-123')
    await userEvent.click(screen.getByRole('button',{name:'로그인'}))
    await screen.findByRole('heading',{name:'내 파티'})
    expect(fetch.mock.calls.find(c=>c[0].includes('/auth/login'))![0]).toContain('rememberMe=false')
  })
  it('회원가입 후 초대 코드와 파티 닉네임을 복원한다', async () => {
    const {router}=setup('/join/invitation?nickname=기존닉네임')
    await userEvent.click(await screen.findByRole('link',{name:'회원가입하기'}))
    await userEvent.type(await screen.findByLabelText('로그인 ID'),'raidmaster')
    await userEvent.type(screen.getByLabelText('비밀번호',{exact:true}),'safe-password-123')
    await userEvent.type(screen.getByLabelText('비밀번호 확인'),'safe-password-123')
    await acceptNecessaryPolicy()
    await userEvent.click(screen.getByRole('button',{name:'회원가입'}))
    await screen.findByRole('heading',{name:'회원가입이 완료되었습니다'})
    await userEvent.click(screen.getByRole('button',{name:/복구 코드 (확인|발급)하기/}))
    await screen.findByRole('heading',{name:/복구 코드 (보관|발급)/})
    await userEvent.click(screen.getByLabelText('복구 코드를 안전한 곳에 저장했습니다.'))
    await userEvent.click(screen.getByRole('button',{name:'저장 확인 후 계속'}))
    await waitFor(()=>expect(router.state.location.pathname).toBe('/join/invitation'))
    expect(await screen.findByLabelText(/내 닉네임/)).toHaveValue('기존닉네임')
    expect(screen.queryByLabelText('로그인 ID')).not.toBeInTheDocument()
  })
  async function fillPassword() {
    await userEvent.click(await screen.findByRole('button',{name:'비밀번호 변경'}))
    await userEvent.type(screen.getByLabelText('현재 비밀번호'),'safe-password-123')
    await userEvent.type(screen.getByLabelText('새 비밀번호',{exact:true}),'replacement-password-456')
    await userEvent.type(screen.getByLabelText('새 비밀번호 확인'),'replacement-password-456')
  }
  it('변경 성공 후 회원 인증과 캐시만 제거하고 비회원 및 기본 파티 설정을 보존한다', async () => {
    seedAccount();writeSessions([{...guest,token:memberToken,accountUserId:1},{...guest,groupId:2}])
    localStorage.setItem('partysync.default-party.v1.account.1','1')
    const {client,fetch}=setup('/account')
    client.setQueryData(['group',1,'private'],{private:true})
    await fillPassword()
    await userEvent.click(screen.getByRole('button',{name:'변경 저장'}))
    await screen.findByRole('heading',{name:'로그인'})
    expect(readAccount()).toBeNull();expect(readSessions().map(s=>s.groupId)).toEqual([2])
    expect(client.getQueryData(['group',1,'private'])).toBeUndefined()
    expect(localStorage.getItem('partysync.default-party.v1.account.1')).toBe('1')
    expect(fetch.mock.calls.filter(c=>c[0].endsWith('/account/password'))).toHaveLength(1)
    expect(sessionStorage.getItem(ACCOUNT_KEY)).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('새 비밀번호')
  })
  it('현재 비밀번호 오류는 입력을 유지하고 기존 인증을 제거하지 않는다', async () => {
    seedAccount();setup('/account',{passwordFailure:true});await fillPassword()
    await userEvent.click(screen.getByRole('button',{name:'변경 저장'}))
    expect(await screen.findByRole('alert')).toHaveTextContent('현재 비밀번호')
    expect(screen.getByLabelText('새 비밀번호',{exact:true})).toHaveValue('replacement-password-456')
    expect(readAccount()).not.toBeNull()
  })
  it('확인 불일치는 서버로 보내지 않으며 취소 후 입력은 남지 않는다', async () => {
    seedAccount();const {fetch}=setup('/account');await fillPassword()
    await userEvent.clear(screen.getByLabelText('새 비밀번호 확인'))
    await userEvent.type(screen.getByLabelText('새 비밀번호 확인'),'different-password')
    await userEvent.click(screen.getByRole('button',{name:'변경 저장'}))
    expect(screen.getByRole('alert')).toHaveTextContent('일치하지')
    expect(fetch.mock.calls.some(c=>c[0].endsWith('/account/password'))).toBe(false)
    await userEvent.click(screen.getByRole('button',{name:'취소'}))
    await userEvent.click(screen.getByRole('button',{name:'비밀번호 변경'}))
    expect(screen.getByLabelText('현재 비밀번호')).toHaveValue('')
  })
  it.each(['https://evil.example','//evil.example','/join/../login','/join/%2F%2Fevil','/join/code?returnTo=https://evil.example','/join/code#evil','/join/code?nickname=a&token=secret','/join/code\\evil','/groups/1'])('외부 또는 허용되지 않은 복원 경로를 거절한다: %s',candidate=>{
    expect(accountReturnTo(candidate)).toBe('/account/groups')
  })
  it('붙여넣은 전체 초대 링크를 내부 경로로 바꾸며 닉네임을 안전하게 인코딩한다',()=>{
    const target=invitationReturnTo('https://party.example/join/Only_Code','닉 & 네임')
    expect(accountReturnTo(target)).toBe(target)
    expect(target).not.toContain('party.example')
  })
})

it('파티 가입의 기존 계정 로그인 실패는 초대와 닉네임을 보존하고 참여 API를 호출하지 않는다', async () => {
  const {fetch}=setup('/join/invitation',{failLogin:true})
  await userEvent.type(await screen.findByLabelText(/내 닉네임/),'가입 닉네임')
  await userEvent.type(screen.getByLabelText('로그인 ID'),'raidmaster')
  await userEvent.type(screen.getByLabelText('비밀번호'),'wrong-password-123')
  await userEvent.click(screen.getByRole('button',{name:'로그인하고 파티 참여하기'}))
  expect(await screen.findByRole('alert')).toHaveTextContent('아이디 또는 비밀번호')
  expect(screen.getByLabelText(/내 닉네임/)).toHaveValue('가입 닉네임')
  expect(screen.getByLabelText(/초대 코드 또는 초대 링크/)).toHaveValue('invitation')
  expect(fetch.mock.calls.some(c=>c[0].endsWith('/account/groups/join'))).toBe(false)
})


describe('회원 탈퇴',()=>{
  it('현재 계정 ID·비밀번호로 재확인 후 계정과 연결 파티 세션을 정리한다',async()=>{
    seedAccount()
    writeSessions([{ ...guest,token:memberToken,accountUserId:1 },{ ...guest,groupId:2,name:'독립 비회원 파티' }])
    const {fetch,router}=setup('/account',{groupsEmpty:true})
    await userEvent.click(await screen.findByRole('button',{name:'회원 탈퇴'}))
    const dialog=screen.getByRole('dialog',{name:'회원 탈퇴'})
    await within(dialog).findByRole('textbox',{name:'로그인 ID 확인'})
    const buttons=within(dialog).getAllByRole('button',{name:'회원 탈퇴'})
    expect(buttons[0]).toBeDisabled()
    await userEvent.type(within(dialog).getByRole('textbox',{name:'로그인 ID 확인'}),'raidmaster')
    await userEvent.type(within(dialog).getByLabelText('현재 비밀번호'),'safe-password-123')
    await userEvent.click(buttons[0])
    await waitFor(()=>expect(router.state.location.pathname).toBe('/'))
    expect(readAccount()).toBeNull()
    expect(readSessions().map(s=>s.groupId)).toEqual([2])
    const req=fetch.mock.calls.find(([url,init])=>url.endsWith('/account')&&init.method==='DELETE')
    expect(JSON.parse(req![1].body)).toEqual({password:'safe-password-123'})
  })
  it('파티장인 파티가 있으면 탈퇴 전에 목록과 위임 이동 경로를 표시한다',async()=>{
    seedAccount()
    const {fetch}=setup('/account',{deleteFailure:true})
    await userEvent.click(await screen.findByRole('button',{name:'회원 탈퇴'}))
    const dialog=screen.getByRole('dialog',{name:'회원 탈퇴'})
    expect(await within(dialog).findByText(/파티장으로 관리 중인 파티가 1개/)).toBeInTheDocument()
    expect(within(dialog).getByRole('link',{name:'멤버 관리로 이동'})).toHaveAttribute('href','/groups/1/members')
    expect(within(dialog).queryByRole('textbox',{name:'로그인 ID 확인'})).not.toBeInTheDocument()
    expect(fetch.mock.calls.some(([url,init])=>url.endsWith('/account') && init?.method==='DELETE')).toBe(false)
    expect(readAccount()).not.toBeNull()
  })
})


describe('내 파티 목록 2차 UI/UX', () => {
  it('회원 파티에 기본 지정은 유지하고 세션 로그아웃 메뉴는 숨긴다', async () => {
    seedAccount()
    writeSessions([{ groupId: 1, name: '원래 파티', token: memberToken, revision: 'member-one', accountUserId: 1 }])
    setup('/account/groups')
    await screen.findByText('원래 파티')
    expect(screen.getByRole('button', { name: '파티 입장' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '기본 파티로 설정' }))
    expect(screen.getByText('기본 파티')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '기본 파티 해제' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '원래 파티 추가 작업' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '그룹 세션 로그아웃' })).not.toBeInTheDocument()
    expect(readSessions()).toHaveLength(1)
  })
  it('비회원 파티는 입장 버튼을 유지하고 로그인 전 계정 연결을 차단한다', async () => {
    writeSessions([guest])
    setup('/account/groups')
    await screen.findByText('원래 파티')
    expect(screen.getByRole('button', { name: '파티 입장' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '계정에 연결하기' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '원래 파티 추가 작업' }))
    const menu = screen.getByRole('group', { name: '원래 파티 추가 작업' })
    await userEvent.click(within(menu).getByRole('button', { name: '기본 파티로 설정' }))
    expect(screen.getByText('기본 파티')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: '원래 파티 추가 작업' })).not.toBeInTheDocument()
  })
})

describe('복구 코드와 비밀번호 재설정 화면',()=>{
  it('내 계정 오른쪽 복구 패널에서 재발급 확인 모달을 열고 새 코드 8개를 확인한다',async()=>{
    seedAccount()
    setup('/account')
    expect(await screen.findByRole('complementary',{name:'안내 사항'})).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button',{name:/복구 코드 관리/}))
    const panel=await screen.findByRole('complementary',{name:'복구 코드 관리'})
    const reissue=await within(panel).findByRole('button',{name:'새 복구 코드 발급'})
    expect(panel).toHaveTextContent('사용 가능')
    expect(panel).toHaveTextContent('8개')
    await userEvent.click(reissue)
    const dialog=screen.getByRole('dialog',{name:'새 복구 코드 발급'})
    expect(within(dialog).getByText(/복구 코드 8개가 모두 무효화/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('현재 비밀번호'),'safe-password-123')
    await userEvent.click(within(dialog).getByRole('button',{name:'새 코드 발급'}))
    expect(await within(panel).findByRole('list',{name:'이번에 발급한 복구 코드'})).toHaveTextContent('0000-0000')
    expect(within(panel).getByRole('button',{name:'저장 확인 후 계속'})).toBeDisabled()
    await userEvent.click(within(panel).getByLabelText('복구 코드를 안전한 곳에 저장했습니다.'))
    await userEvent.click(within(panel).getByRole('button',{name:'저장 확인 후 계속'}))
    expect(await within(panel).findByRole('button',{name:'새 복구 코드 발급'})).toBeInTheDocument()
  })


  it('회원가입 완료 경로를 직접 열어도 가입 성공으로 오인시키지 않는다',async()=>{
    setup('/account/recovery/welcome')
    expect(await screen.findByRole('heading',{name:'가입 완료 화면이 종료되었습니다'})).toBeInTheDocument()
    expect(screen.queryByRole('heading',{name:'회원가입이 완료되었습니다'})).not.toBeInTheDocument()
  })
  it('복구 코드가 전부 소진되면 재발급 안내를 표시한다',async()=>{
    seedAccount()
    setup('/account/recovery',{recoveryExhausted:true})
    expect(await screen.findByRole('alert')).toHaveTextContent('남은 복구 코드가 없습니다')
    expect(await screen.findByRole('button',{name:/새 복구 코드 발급/})).toBeInTheDocument()
  })
  it('로그인 UI에서 기존 회원가입 버튼과 비밀번호 재설정 링크를 제공한다',async()=>{
    const {router}=setup('/login')
    expect(await screen.findByRole('link',{name:'비밀번호 재설정'})).toHaveAttribute('href','/recover?returnTo=%2Faccount%2Fgroups')
    await userEvent.click(screen.getByRole('link',{name:'비밀번호 재설정'}))
    await waitFor(()=>expect(router.state.location.pathname).toBe('/recover'))
    expect(await screen.findByRole('heading',{name:'비밀번호 재설정'})).toBeInTheDocument()
  })
  it('초대 로그인에서 비밀번호 재설정 후 초대·닉네임 복귀 경로를 유지한다',async()=>{
    const returnTo=invitationReturnTo('InvitationCode','닉 & 네임')
    const {router}=setup('/login?returnTo='+encodeURIComponent(returnTo))
    await userEvent.click(await screen.findByRole('link',{name:'비밀번호 재설정'}))
    expect(router.state.location.pathname).toBe('/recover')
    expect(accountReturnTo(new URLSearchParams(router.state.location.search).get('returnTo'))).toBe(returnTo)
    await userEvent.click(await screen.findByRole('link',{name:'로그인으로 돌아가기'}))
    expect(router.state.location.pathname).toBe('/login')
    expect(accountReturnTo(new URLSearchParams(router.state.location.search).get('returnTo'))).toBe(returnTo)
  })
  it('복구 코드 앞뒤 공백을 제거해 서버에 유효 코드만 전송한다',async()=>{
    const {fetch}=setup('/recover')
    await userEvent.type(await screen.findByLabelText('로그인 ID'),'raidmaster')
    await userEvent.type(screen.getByLabelText('미사용 복구 코드'),' ABCD-1234-ABCD-1234-ABCD-1234-ABCD-1234 ')
    await userEvent.type(screen.getByLabelText('새 비밀번호',{exact:true}),'new-safe-password-123')
    await userEvent.type(screen.getByLabelText('새 비밀번호 확인'),'new-safe-password-123')
    await userEvent.click(screen.getByRole('button',{name:'비밀번호 재설정'}))
    await screen.findByText(/모든 기기에서 다시 로그인해야 합니다/)
    const call=fetch.mock.calls.find(([url])=>url.endsWith('/auth/recovery/reset'))!
    expect(JSON.parse(call[1].body).code).toBe('ABCD-1234-ABCD-1234-ABCD-1234-ABCD-1234')
  })
  it('복구 코드를 사용한 재설정과 전체 세션 로그아웃 안내가 정상 동작한다',async()=>{
    const {fetch}=setup('/recover')
    await userEvent.type(await screen.findByLabelText('로그인 ID'),'raidmaster')
    await userEvent.type(screen.getByLabelText('미사용 복구 코드'),'ABCD-1234-ABCD-1234-ABCD-1234-ABCD-1234')
    await userEvent.type(screen.getByLabelText('새 비밀번호',{exact:true}),'new-safe-password-123')
    await userEvent.type(screen.getByLabelText('새 비밀번호 확인'),'new-safe-password-123')
    await userEvent.click(screen.getByRole('button',{name:'비밀번호 재설정'}))
    expect(await screen.findByText(/모든 기기에서 다시 로그인해야 합니다/)).toBeInTheDocument()
    const request=fetch.mock.calls.find(([url])=>url.endsWith('/auth/recovery/reset'))!
    expect(JSON.parse(request[1].body)).toEqual({loginId:'raidmaster',code:'ABCD-1234-ABCD-1234-ABCD-1234-ABCD-1234',newPassword:'new-safe-password-123'})
  })
})
