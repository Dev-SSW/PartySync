import { request, type AccountCredentials, type Credentials } from './client'
import type { Membership, Role } from '../types/api'

export interface AccountUser { userId: number; loginId: string; createdAt: string }
export interface AccountLogin { user: AccountUser; accountAccessToken: string; expiresAt: string }
export interface AccountGroup { groupId: number; groupName: string; memberId: number; nickname: string; role: Role; joinedAt: string }
export interface RecoveryCodeState { number: number; used: boolean }
export interface RecoveryStatus { issued: boolean; available: number; total: number; codes: RecoveryCodeState[] }
export interface IssuedRecoveryCodes { codes: string[] }
export const accountApi = {
  recoveryStatus: (auth: AccountCredentials) => request<RecoveryStatus>('/account/recovery-codes', { auth }),
  issueRecovery: (auth: AccountCredentials, password: string) => request<IssuedRecoveryCodes>('/account/recovery-codes', { auth, method:'POST', body:{ password } }),
  resetRecovery: (loginId: string, code: string, newPassword: string) => request<void>('/auth/recovery/reset', { method:'POST', body:{ loginId, code, newPassword } }),
  register: (loginId: string, password: string, ageConfirmed: boolean, termsAgreed: boolean, remember = false) => request<AccountLogin>(`/auth/register?rememberMe=${remember}`, { method: 'POST', body: { loginId, password, ageConfirmed, termsAgreed } }),
  login: (loginId: string, password: string, remember = true) => request<AccountLogin>(`/auth/login?rememberMe=${remember}`, { method: 'POST', body: { loginId, password } }),
  resumeInvite: (auth: AccountCredentials, inviteCode: string) => request<Membership>('/account/invite/session', { auth, method: 'POST', body: { inviteCode } }),
  join: (auth: AccountCredentials, inviteCode: string, nickname: string) => request<Membership>('/account/groups/join', { auth, method: 'POST', body: { inviteCode, nickname } }),
  deleteAccount: (auth: AccountCredentials, password: string) => request<void>('/account', { auth, method: 'DELETE', body: { password } }),
  changePassword: (auth: AccountCredentials, currentPassword: string, newPassword: string) => request<void>('/account/password', { auth, method: 'PATCH', body: { currentPassword, newPassword } }),
  forget: () => request<void>('/auth/forget', { method: 'POST' }),
  me: (auth: AccountCredentials) => request<AccountUser>('/account/me', { auth }),
  groups: (auth: AccountCredentials) => request<AccountGroup[]>('/account/groups', { auth }),
  claim: (auth: AccountCredentials, memberAccessToken: string) => request<Membership>('/account/memberships/claim', { auth, method: 'POST', body: { memberAccessToken } }),
  enter: (auth: AccountCredentials, groupId: number) => request<Membership>(`/account/groups/${groupId}/session`, { auth, method: 'POST' }),
  logout: (auth: AccountCredentials) => request<void>('/auth/logout', { auth, method: 'POST' }),
  logoutMember: (auth: Credentials) => request<void>('/members/me/session/logout', { auth, method: 'POST' }),
}
