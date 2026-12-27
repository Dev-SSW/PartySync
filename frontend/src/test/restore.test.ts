import { ACCOUNT_INVALID, ApiError, request, restoreAccount } from '../api/client'
import { readAccount, storeAccount } from '../features/account/accountStorage'

const login = { user: { userId: 1, loginId: 'member', createdAt: '' }, accountAccessToken: 'u_' + 'A'.repeat(43), expiresAt: '2030-01-01T00:00:00Z' }
const expired = { token: 'u_' + 'B'.repeat(43), user: login.user, expiresAt: login.expiresAt, revision: 'old' }
const other = { ...expired, token: 'u_' + 'C'.repeat(43), user: { ...login.user, userId: 2 }, revision: 'other' }
describe('쿠키 기반 계정 복원', () => {
  it('동시 복원은 한 번만 요청하고 토큰을 localStorage에 저장하지 않는다', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(login)))
    vi.stubGlobal('fetch', fetch)
    await Promise.all([restoreAccount(), restoreAccount(), restoreAccount()])
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: 'same-origin', cache: 'no-store', headers: { 'X-PartySync-Client': 'web' } })
    expect(readAccount()?.token).toBe(login.accountAccessToken)
    expect(localStorage.length).toBe(0)
  })
  it('일시적인 갱신 장애는 저장된 계정을 폐기하지 않는다', async () => {
    storeAccount({ token: login.accountAccessToken, user: login.user, expiresAt: login.expiresAt, revision: 'old' })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 503 })))
    await expect(restoreAccount()).rejects.toMatchObject({ status: 503 })
    expect(readAccount()?.token).toBe(login.accountAccessToken)
  })
  it('401 계정 요청을 갱신하고 새 Bearer로 한 번만 재시도한다', async () => {
    storeAccount(expired)
    const fetch = vi.fn().mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return new Response(JSON.stringify(login))
      return (init.headers as Record<string, string>).Authorization === `Bearer ${login.accountAccessToken}` ? new Response('{}') : new Response('{}', { status: 401 })
    })
    vi.stubGlobal('fetch', fetch)
    await request('/account/me', { auth: { account: true, token: expired.token } })
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it.each([401, 200])('계정 교체 후 이전 요청의 지연 응답(%i)을 폐기한다', async status => {
    storeAccount(expired)
    let release!: (response: Response) => void
    const delayed = new Promise<Response>(resolve => { release = resolve })
    const fetch = vi.fn().mockReturnValue(delayed)
    vi.stubGlobal('fetch', fetch)
    const invalid = vi.spyOn(window, 'dispatchEvent')
    const pending = request('/account/groups/1/enter', { method: 'POST', auth: { account: true, token: expired.token } })
    storeAccount(other)
    release(new Response('{}', { status }))
    await expect(pending).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' })
    expect(fetch).toHaveBeenCalledOnce()
    expect(invalid.mock.calls.some(([event]) => event.type === ACCOUNT_INVALID)).toBe(false)
    expect(readAccount()).toEqual(other)
  })
  it('계정 교체 이후 이전 토큰 갱신 응답을 적용하지 않는다', async () => {
    storeAccount(expired)
    let release!: (response: Response) => void
    const delayed = new Promise<Response>(resolve => { release = resolve })
    const fetch = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 401 })).mockReturnValueOnce(delayed)
    vi.stubGlobal('fetch', fetch)
    const pending = request('/account/me', { auth: { account: true, token: expired.token } })
    await Promise.resolve()
    expect(fetch).toHaveBeenCalledTimes(2)
    storeAccount(other)
    release(new Response(JSON.stringify(login)))
    await expect(pending).rejects.toMatchObject({ code: 'ACCOUNT_CHANGED' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(readAccount()).toEqual(other)
  })
  it('다른 탭의 쿠키가 현재 탭 계정과 다르면 그 토큰으로 요청을 재전송하지 않는다', async () => {
    storeAccount(expired)
    const fetch = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...login, user: other.user, accountAccessToken: other.token })))
    vi.stubGlobal('fetch', fetch)
    await expect(request('/account/me', { auth: { account: true, token: expired.token } })).rejects.toMatchObject({ status: 401 })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(readAccount()).toEqual(expired)
  })
  it('만료 쿠키는 복원하지 않으며 잘못된 응답을 로그인으로 수락하지 않는다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', { status: 401 })))
    expect(await restoreAccount()).toBeNull()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}')))
    await expect(restoreAccount()).rejects.toBeInstanceOf(ApiError)
    expect(readAccount()).toBeNull()
  })
})
