import { request, type Credentials } from '../../api/client'

export interface ChatMessage {
  messageId: number
  groupId: number
  authorMemberId: number
  authorNickname: string
  content: string
  createdAt: string
  messageType?: 'USER' | 'BOARD_POLL'
  targetPostId?: number | null
}
export interface ChatPage {
  content: ChatMessage[]
  hasMore: boolean
  nextCursor: number | null
}
const base = (auth: Credentials) => '/groups/' + auth.groupId + '/chat'
export const chatApi = {
  messages: (auth: Credentials, cursor?: { before?: number; after?: number }, signal?: AbortSignal) => {
    const params = new URLSearchParams({ size: '50' })
    if (cursor?.before) params.set('before', String(cursor.before))
    if (cursor?.after) params.set('after', String(cursor.after))
    return request<ChatPage>(base(auth) + '/messages?' + params, { auth, signal })
  },
  unread: (auth: Credentials) => request<{ count: number }>(base(auth) + '/unread-count', { auth }),
  state: (auth: Credentials, messageIds: number[], signal: AbortSignal) =>
    request<Pick<ChatMessage, 'messageId' | 'authorNickname'>[]>(base(auth) + '/messages/state', {
      auth, method: 'POST', body: { messageIds }, signal,
    }),
  send: (auth: Credentials, content: string, clientMessageId: string) =>
    request<ChatMessage>(base(auth) + '/messages', {
      auth, method: 'POST', body: { content, clientMessageId },
    }),
  read: (auth: Credentials, messageId: number, signal?: AbortSignal) =>
    request<void>(base(auth) + '/read', { auth, method: 'PUT', body: { messageId }, signal }),
}
