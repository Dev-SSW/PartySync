import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../App'
import { AuthProvider, useAuth } from '../features/member/Auth'
import { readSessions, writeSessions } from '../features/member/storage'
import { storeAccount } from '../features/account/accountStorage'
import { readDefaultParty, writeDefaultParty } from '../features/party/defaultPartyStorage'
import { PARTY_EVENT_KEY } from '../features/party/partyChanges'

function setup(path = 'members', options: { owner?: boolean; account?: boolean; mobile?: boolean; failSave?: boolean; many?: boolean } = {}) {
  if (options.mobile) vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  let role = options.owner === false ? 'MEMBER' : 'OWNER'
  const guest = 'G'.repeat(43), linked = 'm_' + 'A'.repeat(43), expiry = '2030-01-01T00:00:00Z'
  if (options.account) storeAccount({ user: { userId: 1, loginId: 'raidmaster', createdAt: '' }, token: 'u_' + 'A'.repeat(43), expiresAt: expiry, revision: 'account' })
  writeSessions([{ groupId: 1, name: '주말 파티', token: options.account ? linked : guest, revision: 'one', accountUserId: options.account ? 1 : undefined, expiresAt: expiry },
    { groupId: 2, name: '다른 파티', token: 'H'.repeat(43), revision: 'two' }])
  let nickname = '레온', name = '주말 파티', description = '함께 즐기는 파티', deleted = false
  let members = [{ memberId: 10, nickname, role, joinedAt: '2026-12-01T12:00:00' }, { memberId: 11, nickname: '다른 멤버', role: 'MEMBER', joinedAt: '2026-12-02T12:00:00' }, { memberId: 12, nickname: '다른 파티장', role: 'OWNER', joinedAt: '2026-12-02T12:00:00' }]
  if (options.many) members.push(...Array.from({ length: 100 }, (_, i) => ({ memberId: i + 100, nickname: '긴닉네임'.repeat(10), role: 'MEMBER', joinedAt: '2026-12-01T12:00:00' })))
  const reply = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'https://test.invalid').pathname
    const body = init.body ? JSON.parse(init.body as string) : {}
    if (path === '/api/auth/refresh') return reply({}, 401)
    if (path === '/api/account/me') return reply({ userId: 1, loginId: 'raidmaster', createdAt: '' })
    if (path === '/api/account/groups') return reply(deleted ? [] : [{ groupId: 1, groupName: name, memberId: 10, nickname, role, joinedAt: '' }])
    if (path === '/api/members/me/nickname') {
      if (body.nickname === '다른 멤버') return reply({ code: 'NICKNAME_CONFLICT' }, 409)
      if (options.failSave) return reply({}, 503)
      nickname = body.nickname; members[0].nickname = nickname
      return reply({ groupId: 1, memberId: 10, nickname, role })
    }
    if (path === '/api/members/me') {
      const other = (init.headers as Record<string, string>)?.Authorization === 'Bearer ' + 'H'.repeat(43)
      return reply({ groupId: other ? 2 : 1, memberId: other ? 20 : 10, nickname: other ? '유지' : nickname, role })
    }
    if (path === '/api/groups/1/owner' && init.method === 'PATCH') {
      role='MEMBER';members[0].role='MEMBER';members[1].role='OWNER'
      return new Response(null,{status:204})
    }
    if (path === '/api/groups/1/members/me' && init.method === 'DELETE') {
      deleted=true;return new Response(null,{status:204})
    }
    if (path === '/api/groups/1/members/11') { members = members.filter(m => m.memberId !== 11); return new Response(null, { status: 204 }) }
    if (path === '/api/groups/1/members') return reply(members)
    if (path === '/api/groups/1/invite') return reply({ groupId: 1, inviteCode: 'invite-code' })
    if (path === '/api/groups/1' && init.method === 'PATCH') {
      if (options.failSave) return reply({}, 503)
      name = body.name; description = body.description
    }
    if (path === '/api/groups/1' && init.method === 'DELETE') { deleted = true; return new Response(null, { status: 204 }) }
    if (path.includes('/push/')) return reply({ enabled: false })
    return reply({ groupId: 1, name, description, memberCount: members.length, createdAt: '2026-12-01T12:00:00' })
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30000 }, mutations: { retry: false } } })
  client.setQueryData(['group', 2, 'preserved'], 'other cache')
  const router = createMemoryRouter(routes, { initialEntries: ['/groups/1/' + path] })
  let replaceSession!: () => Promise<void>
  function SessionReplacement() {
    const { remember } = useAuth()
    replaceSession = async () => {
      const replacement = { memberId: 14, nickname: '새 멤버', role: 'MEMBER', groupId: 1 } as const
      await remember({
        group: { groupId: 1, name, description, memberCount: 3, createdAt: '' },
        member: { ...replacement, joinedAt: '' }, memberAccessToken: 'R'.repeat(43),
      })
      const revision = readSessions().find(session => session.groupId === 1)?.revision
      client.setQueryData(['group', 1, revision, 'me'], replacement)
    }
    return null
  }
  render(<QueryClientProvider client={client}><AuthProvider><SessionReplacement/><RouterProvider router={router} /></AuthProvider></QueryClientProvider>)
  return { fetch, client, router, replaceSession: () => replaceSession() }
}
const main = () => within(screen.getByRole('main'))
const writes = (fetch: ReturnType<typeof setup>['fetch'], method: string) => fetch.mock.calls.filter(([, init]) => init?.method === method)

describe('파티 관리 3B', () => {
  it.each([false, true])('PC·모바일 멤버 정보와 가입일·본인 표시 (%s)', async mobile => {
    setup('members', { mobile, many: true })
    const list = await screen.findByRole('list', { name: '파티 멤버' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(103)
    expect(within(list).getByText('나')).toBeInTheDocument()
    expect(list).toHaveTextContent('가입 2026년 12월 1일')
    expect(main().getByText('103명')).toBeInTheDocument()
  })
  it.each([true, false])('OWNER·일반 멤버 모두 본인 닉네임 수정과 파티 목록 갱신 (%s)', async owner => {
    const { router, fetch } = setup('members', { owner, account: true })
    await userEvent.click(await screen.findByRole('button', { name: '닉네임 수정' }))
    const input = screen.getByRole('textbox', { name: '닉네임' })
    await userEvent.clear(input); await userEvent.type(input, '새 닉네임')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await screen.findByText('닉네임을 변경했습니다.')
    expect(screen.getByRole('list', { name: '파티 멤버' })).toHaveTextContent('새 닉네임')
    expect(writes(fetch, 'PATCH')[0][1]?.body).toBe(JSON.stringify({ nickname: '새 닉네임' }))
    await act(async () => { await router.navigate('/account/groups') })
    await screen.findByText('닉네임 새 닉네임')
  })
  it('닉네임 중복 오류 후 입력값을 보존한다', async () => {
    setup()
    await userEvent.click(await screen.findByRole('button', { name: '닉네임 수정' }))
    const input = screen.getByRole('textbox', { name: '닉네임' })
    await userEvent.clear(input); await userEvent.type(input, '다른 멤버')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await screen.findByRole('alert')
    expect(input).toHaveValue('다른 멤버')
  })
  it('강퇴 모달에서 취소·확인하고 목록을 갱신한다', async () => {
    const { fetch } = setup()
    const list = await screen.findByRole('list', { name: '파티 멤버' })
    expect(within(list).getAllByRole('button', { name: '강퇴' })).toHaveLength(1)
    await userEvent.click(within(list).getByRole('button', { name: '강퇴' }))
    let modal = screen.getByRole('dialog', { name: '멤버 강퇴' })
    expect(modal).toHaveTextContent('다른 멤버')
    await userEvent.click(within(modal).getByRole('button', { name: '취소' }))
    expect(writes(fetch, 'DELETE')).toHaveLength(0)
    await userEvent.click(within(list).getByRole('button', { name: '강퇴' }))
    modal = screen.getByRole('dialog', { name: '멤버 강퇴' })
    await userEvent.click(within(modal).getByRole('button', { name: '강퇴하기' }))
    await waitFor(() => expect(list).not.toHaveTextContent('다른 멤버'))
  })
  it('파티장은 다른 멤버에게 권한을 위임하고 일반 멤버로 변경된다',async()=>{
    const {fetch}=setup()
    const list=await screen.findByRole('list',{name:'파티 멤버'})
    await userEvent.click(within(list).getByRole('button',{name:'권한 위임'}))
    const dialog=screen.getByRole('dialog',{name:'파티장 권한 위임'})
    expect(dialog).toHaveTextContent('다른 멤버')
    await userEvent.click(within(dialog).getByRole('button',{name:'권한 위임'}))
    expect(await screen.findByRole('heading',{name:'파티장 권한을 위임했습니다'})).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button',{name:'멤버 목록 확인'}))
    await waitFor(()=>expect(within(screen.getByRole('list',{name:'파티 멤버'})).getByText('다른 멤버').closest('li')).toHaveTextContent('파티장'))
    expect(fetch.mock.calls.some(([u,init])=>u.endsWith('/groups/1/owner')&&init?.method==='PATCH')).toBe(true)
    expect(screen.queryByRole('button',{name:'강퇴'})).not.toBeInTheDocument()
  })
  it('일반 멤버는 확인창 이후 파티에서 나가며 계정과 다른 파티를 유지한다',async()=>{
    writeDefaultParty(1,1)
    const {router,client,fetch}=setup('settings',{owner:false,account:true})
    await userEvent.click(await screen.findByRole('button',{name:'파티 나가기'}))
    const modal=screen.getByRole('dialog',{name:'파티 나가기'})
    expect(within(modal).getByText(/게시판 투표 참여는 익명화되어 집계에 남습니다/)).toBeInTheDocument()
    await userEvent.click(within(modal).getByRole('button',{name:'파티 나가기'}))
    await waitFor(()=>expect(router.state.location.pathname).toBe('/account/groups'))
    expect(await screen.findByRole('heading',{name:'파티에서 나갔습니다'})).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link',{name:'내 파티 목록으로'}))
    expect(readSessions().map(s=>s.groupId)).toEqual([2])
    expect(readDefaultParty(1)).toBeNull()
    expect(client.getQueryData(['group',2,'preserved'])).toBe('other cache')
    expect(fetch.mock.calls.some(([u,init])=>u.endsWith('/groups/1/members/me')&&init?.method==='DELETE')).toBe(true)
  })
  it('파티장은 나가기 버튼에서 권한 위임 필요 안내를 확인한다',async()=>{
    setup('settings')
    await userEvent.click(await screen.findByRole('button',{name:'파티 나가기'}))
    const dialog=screen.getByRole('dialog',{name:'파티 나가기'})
    expect(within(dialog).getByText('지금은 파티를 나갈 수 없습니다.')).toBeInTheDocument()
    expect(within(dialog).getByRole('link',{name:'멤버 관리로 이동'})).toHaveAttribute('href','/groups/1/members')
  })
  it('파티장 나가기 제한 모달에서 Tab으로 멤버 관리 링크에 접근할 수 있다',async()=>{
    setup('settings')
    await userEvent.click(await screen.findByRole('button',{name:'파티 나가기'}))
    const dialog=screen.getByRole('dialog',{name:'파티 나가기'})
    const link=within(dialog).getByRole('link',{name:'멤버 관리로 이동'})
    await userEvent.tab()
    await userEvent.tab()
    expect(link).toHaveFocus()
    await userEvent.tab()
    expect(within(dialog).getByRole('button',{name:'파티 나가기 닫기'})).toHaveFocus()
    await userEvent.tab({shift:true})
    expect(link).toHaveFocus()
  })
  it('일반 멤버는 강퇴·파티 수정·삭제 UI가 없다', async () => {
    const { router } = setup('members', { owner: false })
    await screen.findByRole('list', { name: '파티 멤버' })
    expect(screen.queryByRole('button', { name: '강퇴' })).not.toBeInTheDocument()
    await act(async () => { await router.navigate('/groups/1/settings') })
    await screen.findByText('파티 정보')
    expect(screen.queryByRole('button', { name: '수정하기' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '파티 삭제' })).not.toBeInTheDocument()
  })
  it('초대 코드·링크 복사와 수동 복사 대안을 제공한다', async () => {
    const user = userEvent.setup()
    setup('invite')
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(await screen.findByRole('button', { name: '초대 링크 복사' }))
    expect(copy).toHaveBeenLastCalledWith(window.location.origin + '/join/invite-code')
    await user.click(screen.getByRole('button', { name: '초대 코드 복사' }))
    expect(copy).toHaveBeenLastCalledWith('invite-code')
    copy.mockRejectedValueOnce(new Error('Denied'))
    await user.click(screen.getByRole('button', { name: '초대 코드 복사' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('textbox', { name: '초대 코드' })).toHaveAttribute('readonly')
    expect(screen.getByRole('textbox', { name: '초대 링크' })).toHaveValue(window.location.origin + '/join/invite-code')
  })
  it('일반 멤버 초대는 API 호출을 생략한다', async () => {
    const { fetch } = setup('invite', { owner: false })
    await screen.findByText('초대 링크와 코드는 파티장만 확인할 수 있습니다.')
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/invite'))).toBe(false)
  })
  it('읽기·편집·취소 전환과 변경 없는 저장을 차단한다', async () => {
    const { fetch } = setup('settings')
    await userEvent.click(await screen.findByRole('button', { name: '수정하기' }))
    expect(screen.getByRole('textbox', { name: '파티명' })).toHaveValue('주말 파티')
    expect(screen.getByRole('textbox', { name: '파티명' })).toHaveAttribute('maxlength', '100')
    expect(screen.getByRole('textbox', { name: '파티 소개' })).toHaveAttribute('maxlength', '2000')
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: '취소' }))
    expect(writes(fetch, 'PATCH')).toHaveLength(0)
    expect(screen.queryByRole('textbox', { name: '파티명' })).not.toBeInTheDocument()
  })
  it('파티명 저장 후 헤더·저장 세션·내 파티에 반영한다', async () => {
    const { router } = setup('settings', { account: true })
    await userEvent.click(await screen.findByRole('button', { name: '수정하기' }))
    const input = screen.getByRole('textbox', { name: '파티명' })
    await userEvent.clear(input); await userEvent.type(input, '새 파티명')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await screen.findByText('파티 정보를 저장했습니다.')
    expect(screen.getByRole('button', { name: /현재 파티 새 파티명/ })).toBeInTheDocument()
    expect(readSessions().find(s => s.groupId === 1)?.name).toBe('새 파티명')
    await act(async () => { await router.navigate('/account/groups') })
    await screen.findByText('새 파티명')
  })
  it('설정 저장 실패 시 편집 내용을 보존한다', async () => {
    setup('settings', { failSave: true })
    await userEvent.click(await screen.findByRole('button', { name: '수정하기' }))
    const input = screen.getByRole('textbox', { name: '파티 소개' })
    await userEvent.clear(input); await userEvent.type(input, '저장할 초안')
    await userEvent.click(screen.getByRole('button', { name: '저장' }))
    await screen.findByRole('alert')
    expect(input).toHaveValue('저장할 초안')
    expect(screen.getByRole('button', { name: '저장' })).toBeEnabled()
  })
  it.each([false, true])('회원·비회원 삭제 확인·세션·캐시·기본값 정리 (%s)', async account => {
    writeDefaultParty(1, account ? 1 : undefined)
    writeDefaultParty(2, 99)
    const { router, client, fetch } = setup('settings', { account })
    await userEvent.click(await screen.findByRole('button', { name: '파티 삭제' }))
    const dialog = screen.getByRole('dialog', { name: '파티 삭제' })
    const submit = within(dialog).getByRole('button', { name: '영구 삭제' })
    expect(submit).toBeDisabled()
    const input = within(dialog).getByRole('textbox')
    await userEvent.type(input, '주말 파티 ')
    expect(submit).toBeDisabled()
    await userEvent.clear(input); await userEvent.type(input, '주말 파티')
    expect(submit).toBeEnabled()
    await userEvent.click(submit)
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/groups'))
    expect(readSessions().map(s => s.groupId)).toEqual([2])
    expect(readDefaultParty(account ? 1 : undefined)).toBeNull()
    expect(readDefaultParty(99)).toBe(2)
    expect(client.getQueryData(['group', 2, 'preserved'])).toBe('other cache')
    expect(client.getQueryCache().findAll({ queryKey: ['group', 1] })).toHaveLength(0)
    expect(writes(fetch, 'DELETE')[0][1]?.body).toBe(JSON.stringify({ confirmationName: '주말 파티' }))
  })
  it('다른 탭의 삭제 이벤트로 해당 파티만 정리한다', async () => {
    writeDefaultParty(1)
    const { client } = setup('settings')
    await screen.findByText('파티 정보')
    await act(async () => { window.dispatchEvent(new StorageEvent('storage', { key: PARTY_EVENT_KEY, newValue: JSON.stringify({ groupId: 1, deleted: true, revision: 'other-tab' }) })) })
    await screen.findByText('그룹 접근 권한을 확인해 주세요')
    expect(readSessions().map(s => s.groupId)).toEqual([2])
    expect(readDefaultParty()).toBeNull()
    expect(client.getQueryData(['group', 2, 'preserved'])).toBe('other cache')
  })
  it.each([2, undefined, 1])('탈퇴 이벤트의 계정 범위(%s)가 일치할 때만 세션을 제거한다', async accountUserId => {
    setup('settings', { account: true })
    await screen.findByText('파티 정보')
    await act(async () => {
      window.dispatchEvent(new StorageEvent('storage', {
        key: PARTY_EVENT_KEY,
        newValue: JSON.stringify({ groupId: 1, left: true, accountUserId }),
      }))
    })
    expect(readSessions().map(session => session.groupId)).toEqual(accountUserId === 1 ? [2] : [2, 1])
  })
  it('동일한 파티에서 세션이 교체되면 이전 세션의 파티 선택창을 닫는다', async () => {
    const { replaceSession } = setup('settings')
    const toggle = await screen.findByRole('button', { name: /현재 파티 주말 파티/ })
    await userEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await act(async () => { await replaceSession() })
    expect(await screen.findByRole('button', { name: /현재 파티 주말 파티/ })).toHaveAttribute('aria-expanded', 'false')
  })
  it('삭제 모달 Escape 취소와 포커스 복원을 지원한다', async () => {
    const { fetch } = setup('settings')
    const trigger = await screen.findByRole('button', { name: '파티 삭제' })
    await userEvent.click(trigger)
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    expect(writes(fetch, 'DELETE')).toHaveLength(0)
  })
})
