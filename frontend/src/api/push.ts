import { request, type Credentials } from './client'

export type PushCategory = 'SCHEDULE' | 'RECRUITMENT' | 'BOARD_POLL' | 'CHAT' | 'COMMENT' | 'NOTICE'
export interface PushCategoryPreference { category: PushCategory; enabled: boolean }
export type PushEvent = 'INSTANT_RECRUITMENT' | 'RECRUITMENT_CREATED' | 'RECRUITMENT_CHANGED' | 'RECRUITMENT_FULL' | 'RECRUITMENT_CLOSED' | 'RECRUITMENT_START' | 'RECRUITMENT_UNANSWERED' | 'SCHEDULE_CHANGED' | 'WEEKLY_CHECK' | 'NOTICE_NEW' | 'COMMENT_NEW' | 'BOARD_POLL_CREATED' | 'BOARD_POLL_CLOSED'
export interface PushEventPreference { event: PushEvent; enabled: boolean }
export interface QuietHours { enabled: boolean; start: string; end: string }
const base = '/members/me/push'
export const pushApi = {
  preferences: (auth: Credentials) => request<PushCategoryPreference[]>(`${base}/preferences`, { auth }),
  setPreference: (auth: Credentials, category: PushCategory, enabled: boolean) =>
    request<void>(`${base}/preferences/${category}`, { auth, method: 'PUT', body: { enabled } }),
  events: (auth: Credentials) => request<PushEventPreference[]>(`${base}/events`,{ auth }),
  setEvent: (auth: Credentials,event: PushEvent,enabled: boolean) =>
    request<void>(`${base}/events/${event}`,{auth,method:'PUT',body:{enabled}}),
  quietHours: (auth: Credentials) => request<QuietHours>(`${base}/quiet-hours`,{auth}),
  setQuietHours: (auth: Credentials,quiet: QuietHours) =>
    request<void>(`${base}/quiet-hours`,{auth,method:'PUT',body:quiet}),
  configuration: (auth: Credentials) => request<{ enabled: boolean; publicKey: string }>(`${base}/configuration`, { auth }),
  status: (auth: Credentials, endpoint: string) => request<{ subscribed: boolean }>(`${base}/status`, { auth, method: 'POST', body: { endpoint } }),
  subscribe: (auth: Credentials, subscription: PushSubscriptionJSON) => request<void>(`${base}/subscription`, { auth, method: 'PUT', body: subscription }),
  unsubscribe: (auth: Credentials, endpoint: string) => request<void>(`${base}/subscription`, { auth, method: 'DELETE', body: { endpoint } }),
}
