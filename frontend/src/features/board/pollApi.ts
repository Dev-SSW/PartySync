import { ApiError, request, type Credentials } from '../../api/client'

export type Visibility = 'PUBLIC' | 'ANONYMOUS'
export type SelectionMode = 'SINGLE' | 'MULTIPLE'
export interface PollCreation {
  optionKind: 'text' | 'date'
  visibility: Visibility
  selectionMode: SelectionMode
  closesAt: string
  options: string[]
}
export interface PollResult {
  postId: number
  authorMemberId: number
  visibility: Visibility
  selectionMode: SelectionMode
  closesAt: string
  closed: boolean
  resultsVisible: boolean
  ballotCount: number | null
  myOptionIds: number[]
  options: {
    optionId: number
    label: string
    voteCount: number | null
    voters: { memberId: number; nickname: string }[]
  }[]
}
const root = (auth: Credentials, postId: number) =>
  '/groups/' + auth.groupId + '/posts/' + postId + '/poll'

export const pollApi = {
  get: async (auth: Credentials, id: number): Promise<PollResult | null> => {
    try {
      const result = await request<PollResult>(root(auth, id), { auth })
      // The legacy board-test fixtures may not have poll data.
      return result && Array.isArray(result.options) && Array.isArray(result.myOptionIds) ? result : null
    } catch (error) {
      if (error instanceof ApiError && error.code === 'POLL_NOT_FOUND') return null
      throw error
    }
  },
  close: (auth: Credentials, id: number) => request<PollResult>(root(auth,id) + '/close', { auth, method:'PATCH' }),
  vote: (auth: Credentials, id: number, optionIds: number[]) =>
    request<PollResult>(root(auth, id) + '/my-vote', {
      auth, method: 'PUT', body: { optionIds },
    }),
}
