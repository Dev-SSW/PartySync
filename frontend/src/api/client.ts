import type {
  AvailableHoursResult,
  CommonAvailability,
  Group,
  GroupAvailability,
  Member,
  Membership,
  Me,
  OverrideSchedule,
  Slot,
  WeeklySchedule,
  WeeklySlot,
} from '../types/api'
import { accountGeneration, readAccount, storeAccount } from '../features/account/accountStorage'
import { withRefreshLock } from '../features/account/refreshLock'
import { readSessions } from '../features/member/storage'
import type { AccountLogin } from './account'

export const ACCOUNT_RESTORED = 'partysync:account-restored'
let refreshFlight: { generation: number; promise: Promise<AccountLogin | null> } | undefined
/** 동시 갱신 요청을 합치고 HttpOnly 쿠키로 계정을 복원한다. */
export function restoreAccount(): Promise<AccountLogin | null> {
  const generation = accountGeneration()
  if (refreshFlight?.generation === generation) return refreshFlight.promise
  const owner = readAccount()?.user.userId
  const checkGeneration = () => {
    if (generation !== accountGeneration()) throw authChanged()
  }
  const run = async () => {
    checkGeneration()
    const response = await fetch(`${import.meta.env.VITE_API_BASE_URL || '/api'}/auth/refresh`, {
      method: 'POST', headers: { 'X-PartySync-Client': 'web', Accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store',
    })
    checkGeneration()
    if (response.status === 401) return null
    if (!response.ok) throw new ApiError(response.status, 'REFRESH_FAILED', 'Refresh failed')
    const login = await response.json() as AccountLogin
    if (!/^u_[A-Za-z0-9_-]{43}$/.test(login.accountAccessToken) || !Number.isSafeInteger(login.user?.userId) || !Number.isFinite(Date.parse(login.expiresAt))) throw new ApiError(502, 'INVALID_REFRESH', 'Invalid refresh response')
    checkGeneration()
    if (owner !== undefined && owner !== login.user.userId) return null
    storeAccount({ token: login.accountAccessToken, user: login.user, expiresAt: login.expiresAt, revision: crypto.randomUUID() }, true)
    window.dispatchEvent(new Event(ACCOUNT_RESTORED))
    return login
  }
  const promise = withRefreshLock(run).finally(() => {
    if (refreshFlight?.promise === promise) refreshFlight = undefined
  })
  refreshFlight = { generation, promise }
  return promise
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message)
  }
}
export const AUTH_INVALID = 'partysync:auth-invalid'
export const ACCOUNT_INVALID = 'partysync:account-invalid'
export type AccountCredentials = { account: true; token: string; generation?: number }
const authChanged = () => new ApiError(409, 'ACCOUNT_CHANGED', 'Authentication session changed')
/** 이미 조회한 화면은 일시적인 통신/서버 오류에도 유지해 편집 초안을 보존합니다. */
export function isTemporaryError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof ApiError && error.status >= 500)
}
export type Credentials = { groupId: number; token: string }
const messages: Record<string, string> = {
  ACCOUNT_RESTRICTED: '서비스 이용이 제한되었습니다. 제재 안내 및 이의제기를 확인해 주세요.',
  AVAILABILITY_EDIT_CONFLICT: '다른 편집에서 일정을 변경했습니다. 최신 일정을 확인해 주세요.',
  NOTIFICATION_CHANGED: '새 알림이 추가되었습니다. 갱신된 알림을 확인해 주세요.',
  CURRENT_PASSWORD_INVALID: '현재 비밀번호를 확인해 주세요.',
  RECOVERY_CODE_INVALID: '복구 코드가 올바르지 않거나 이미 사용되었습니다. 사용하지 않은 코드를 확인해 주세요.',
  PASSWORD_UNCHANGED: '기존 비밀번호와 다른 새 비밀번호를 입력해 주세요.',
  LOGIN_ID_CONFLICT: '이미 사용 중인 로그인 ID입니다.',
  AUTH_RATE_LIMITED: '로그인 시도가 많습니다. 5분 후 다시 시도해 주세요.',
  PUBLIC_API_RATE_LIMITED: '그룹 생성·참여 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
  CLAIM_UNAVAILABLE: '사용할 수 없는 비회원 참여 정보입니다. 이미 연결한 그룹은 내 계정에서 다시 입장해 주세요.',
  MEMBERSHIP_CONFLICT: '이 계정은 이미 해당 그룹에 연결되어 있습니다. 내 계정에서 기존 멤버로 입장해 주세요.',
  CATEGORY_NAME_CONFLICT: '이 그룹에서 이미 사용 중인 카테고리 이름입니다.',
  CATEGORY_IN_USE: '이 카테고리에 게시글이 있어 삭제할 수 없습니다. 게시글을 먼저 정리해 주세요.',
  CATEGORY_CONFLICT: '카테고리가 사용 중이거나 변경되었습니다. 목록을 확인하고 다시 시도해 주세요.',
  CATEGORY_NOT_FOUND: '사용할 수 없는 카테고리입니다. 목록을 다시 확인해 주세요.',
  POST_NOT_FOUND: '게시글을 찾을 수 없습니다.',
  NICKNAME_CONFLICT: '이 그룹에서 이미 사용 중인 닉네임입니다. 다른 닉네임을 입력해 주세요.',
  INVITE_NOT_FOUND: '사용할 수 없는 초대 코드입니다. 초대한 파티원에게 링크를 확인해 주세요.',
  GROUP_NOT_FOUND: '삭제되었거나 찾을 수 없는 파티입니다.',
  OWNER_TRANSFER_REQUIRED: '파티장 권한을 다른 멤버에게 위임하거나 해당 파티를 삭제해 주세요.',
  OWNER_TARGET_INVALID: '권한을 받을 활성 일반 멤버를 선택해 주세요.',
  PARTY_NAME_MISMATCH: '파티 이름이 변경되었을 수 있습니다. 현재 이름을 확인하고 정확히 입력해 주세요.',
  INVALID_REQUEST: '입력한 값이나 날짜 범위를 다시 확인해 주세요.',
}
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401)
      return '인증 정보를 확인할 수 없습니다. 계정에 연결한 그룹은 로그인 후 다시 입장해 주세요. 비회원은 보유한 참여 정보를 확인해 주세요.'
    if (error.code === 'ACCOUNT_RESTRICTED') return messages.ACCOUNT_RESTRICTED
    if (error.code === 'INVALID_PASSWORD')
      return /^비밀번호는 (6|12)자 이상, UTF-8 72바이트 이하여야 합니다\./.test(error.message)
        ? error.message : '비밀번호의 길이와 사용 가능한 문자를 확인해 주세요.'
    if (error.status === 403) return '이 그룹 또는 기능에 접근할 권한이 없습니다.'
    return (
      messages[error.code] ||
      (error.status === 404
        ? '요청한 정보를 찾을 수 없습니다.'
        : error.status === 409
          ? '다른 요청과 충돌했습니다. 다시 시도해 주세요.'
          : '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.')
    )
  }
  return '서버에 연결할 수 없습니다. 연결 상태를 확인하고 다시 시도해 주세요.'
}

export async function request<T>(
  path: string,
  options: { method?: string; body?: unknown; auth?: Credentials | AccountCredentials; signal?: AbortSignal; headers?: Record<string,string> } = {},
): Promise<T> {
  let { auth } = options
  const accountAuth = auth && 'account' in auth ? auth : undefined
  const memberAuth = auth && 'groupId' in auth ? auth : undefined
  const generation = accountAuth?.generation ?? accountGeneration()
  const account = accountAuth && readAccount()
  const memberSession = () => memberAuth && readSessions().find(s => s.groupId === memberAuth.groupId)
  const member = memberSession()
  const checkSession = () => {
    if ((accountAuth || member?.accountUserId) && generation !== accountGeneration()) throw authChanged()
    if (member && memberSession()?.revision !== member.revision) throw authChanged()
  }
  checkSession()
  if (accountAuth && account && accountAuth.generation === undefined && accountAuth.token !== account.token) throw authChanged()
  if (member && memberAuth?.token !== member.token) throw authChanged()

  const headers: Record<string, string> = { Accept: 'application/json', 'X-PartySync-Client': 'web', ...options.headers }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  const send = () => fetch(`${import.meta.env.VITE_API_BASE_URL || '/api'}${path}`, {
    method: options.method || 'GET',
    headers: auth ? { ...headers, Authorization: `Bearer ${auth.token}` } : headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    credentials: 'same-origin',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  })
  let response = await send()
  checkSession()
  if (response.status === 401 && accountAuth && account) {
    const current = readAccount()
    const token = current && current.token !== accountAuth.token ? current.token : (await restoreAccount())?.accountAccessToken
    checkSession()
    if (token && !options.signal?.aborted) {
      auth = { ...accountAuth, token }
      response = await send()
      checkSession()
    }
  }
  if (!response.ok) {
    if (response.status === 401 && auth)
      window.dispatchEvent(new CustomEvent('account' in auth ? ACCOUNT_INVALID : AUTH_INVALID, { detail: auth }))
    const data = (await response.json().catch(() => ({}))) as { code?: string }
    throw new ApiError(response.status, data.code || 'UNKNOWN', 'API request failed')
  }
  const value = response.status === 204 ? undefined : await response.json()
  checkSession()
  return value as T
}
const range = (from: string, to: string) => `?${new URLSearchParams({ from, to })}`
export const api = {
  previewInvite: (inviteCode: string) => request<{ name: string }>('/groups/invite/preview', { method: 'POST', body: { inviteCode } }),
  checkInvite: (auth: Credentials, inviteCode: string) => request<{ matches: boolean }>(`/groups/${auth.groupId}/invite/check`, { auth, method: 'POST', body: { inviteCode } }),
  rename: (auth: Credentials, nickname: string) => request<Me>('/members/me/nickname', { auth, method: 'PATCH', body: { nickname } }),
  updateGroup: (auth: Credentials, body: { name: string; description: string }) => request<Group>(`/groups/${auth.groupId}`, { auth, method: 'PATCH', body }),
  deleteGroup: (auth: Credentials, confirmationName: string) => request<void>(`/groups/${auth.groupId}`, { auth, method: 'DELETE', body: { confirmationName } }),
  leaveGroup: (auth: Credentials) => request<void>(`/groups/${auth.groupId}/members/me`, { auth, method: 'DELETE' }),
  transferOwner: (auth: Credentials, nextOwnerId: number) => request<void>(`/groups/${auth.groupId}/owner`, { auth, method: 'PATCH', body: { nextOwnerId } }),
  removeMember: (auth: Credentials, memberId: number) => request<void>(`/groups/${auth.groupId}/members/${memberId}`, { auth, method: 'DELETE' }),
  create: (body: { name: string; description?: string; ownerNickname: string },auth: AccountCredentials) =>
    request<Membership>('/groups', { method: 'POST', body,auth }),
  join: (body: { inviteCode: string; nickname: string; ageConfirmed:boolean; termsAgreed:boolean }, auth?: AccountCredentials) =>
    request<Membership>('/groups/join', { method: 'POST', body, auth }),
  me: (auth: Credentials) => request<Me>('/members/me', { auth }),
  group: (auth: Credentials) => request<Group>(`/groups/${auth.groupId}`, { auth }),
  members: (auth: Credentials) => request<Member[]>(`/groups/${auth.groupId}/members`, { auth }),
  invite: (auth: Credentials) =>
    request<{ groupId: number; inviteCode: string }>(`/groups/${auth.groupId}/invite`, { auth }),
  weekly: (auth: Credentials) =>
    request<WeeklySchedule>('/members/me/weekly-availability', { auth }),
  saveWeekly: (auth: Credentials, slots: WeeklySlot[], revision?: number) =>
    request<WeeklySchedule>('/members/me/weekly-availability', {
      method: 'PUT',
      auth,
      body: { slots, revision },
    }),
  overrides: (auth: Credentials, from: string, to: string, includeMissing = false) =>
    request<OverrideSchedule[]>(`/members/me/availability-overrides${range(from, to)}${includeMissing ? '&includeMissing=true' : ''}`, { auth }),
  saveOverride: (auth: Credentials, date: string, slots: Slot[], revision?: number) =>
    request<OverrideSchedule>(`/members/me/availability-overrides/${date}`, {
      method: 'PUT',
      auth,
      body: { slots, revision },
    }),
  deleteOverride: (auth: Credentials, date: string, revision?: number) =>
    request<void>(`/members/me/availability-overrides/${date}${revision === undefined ? '' : `?revision=${revision}`}`, { method: 'DELETE', auth }),
  addAvailableHours: (auth: Credentials, date: string, hours: number[]) =>
    request<AvailableHoursResult>(`/members/me/availability-overrides/${date}/available-hours`, {
      method: 'PATCH', auth, body: { hours },
    }),
  availability: (auth: Credentials, from: string, to: string) =>
    request<GroupAvailability>(`/groups/${auth.groupId}/availability${range(from, to)}`, { auth }),
  common: (auth: Credentials, from: string, to: string) =>
    request<CommonAvailability>(`/groups/${auth.groupId}/common-availability${range(from, to)}`, {
      auth,
    }),
}
