import { request, type Credentials } from './client'

export type PushCategory = 'SCHEDULE' | 'RECRUITMENT' | 'BOARD_POLL' | 'CHAT' | 'COMMENT' | 'NOTICE'
export interface PushCategoryPreference { category: PushCategory; enabled: boolean }
const base = '/members/me/push'
export const pushApi = {
  preferences: (auth: Credentials) => request<PushCategoryPreference[]>(`${base}/preferences`, { auth }),
  setPreference: (auth: Credentials, category: PushCategory, enabled: boolean) =>
    request<void>(`${base}/preferences/${category}`, { auth, method: 'PUT', body: { enabled } }),
  configuration: (auth: Credentials) => request<{ enabled: boolean; publicKey: string }>(`${base}/configuration`, { auth }),
  status: (auth: Credentials, endpoint: string) => request<{ subscribed: boolean }>(`${base}/status`, { auth, method: 'POST', body: { endpoint } }),
  subscribe: (auth: Credentials, subscription: PushSubscriptionJSON) => request<void>(`${base}/subscription`, { auth, method: 'PUT', body: subscription }),
  unsubscribe: (auth: Credentials, endpoint: string) => request<void>(`${base}/subscription`, { auth, method: 'DELETE', body: { endpoint } }),
}
