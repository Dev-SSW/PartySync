import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PollPanel } from '../features/board/PollPanel'
import type { PollResult } from '../features/board/pollApi'

const session = { groupId: 1, token: 'A'.repeat(43), name: 'Party', revision: 'board-poll' }
vi.mock('../features/member/Auth', () => ({
  useGroupSession: () => ({ session, key: ['group',1,'board-poll'] }),
}))

const base: PollResult = {
  postId: 42, visibility: 'ANONYMOUS', selectionMode: 'MULTIPLE',
  closesAt: '2030-01-01T10:00:00Z', closed: false, resultsVisible: false,
  ballotCount: null, myOptionIds: [],
  options: [
    { optionId: 10, label: '금요일', voteCount: null, voters: [] },
    { optionId: 11, label: '토요일', voteCount: null, voters: [] },
  ],
}
function setup(poll: PollResult) {
  let current = structuredClone(poll)
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'https://test.invalid').pathname
    if (path === '/api/groups/1/posts/42/poll' && (!init.method || init.method === 'GET'))
      return new Response(JSON.stringify(current), { status: 200 })
    if (path === '/api/groups/1/posts/42/poll/my-vote' && init.method === 'PUT') {
      const data = JSON.parse(init.body as string) as { optionIds: number[] }
      current = { ...current, myOptionIds: data.optionIds }
      return new Response(JSON.stringify(current), { status: 200 })
    }
    throw new Error('Unexpected URL: '+url)
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PollPanel postId={42}/></QueryClientProvider>)
  return { fetch, client }
}

it('익명 투표는 진행 중 집계와 응답자 이름을 숨기고 내 응답만 저장한다', async () => {
  const { fetch } = setup(base)
  await screen.findByRole('heading', { name: '선택지 투표' })
  expect(screen.getByText(/익명 투표 결과는 마감 시각 이후 공개/)).toBeInTheDocument()
  expect(screen.queryByText(/총 [0-9]+명 응답/)).not.toBeInTheDocument()
  expect(screen.queryByText(/응답자:/)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('checkbox', { name: '금요일' }))
  await userEvent.click(screen.getByRole('checkbox', { name: '토요일' }))
  await userEvent.click(screen.getByRole('button', { name: '투표하기' }))
  await screen.findByRole('status')
  expect(screen.getByRole('checkbox', { name: '금요일' })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: '토요일' })).toBeChecked()
  const sent = fetch.mock.calls.find(([,opts]) => opts?.method === 'PUT')!
  expect(JSON.parse(sent[1]?.body as string)).toEqual({ optionIds: [10,11] })
  expect(screen.queryByText(/응답자:/)).not.toBeInTheDocument()
})

it('공개 투표 결과에는 선택지 집계와 응답자 닉네임이 표시된다', async () => {
  setup({ ...base, visibility: 'PUBLIC', selectionMode: 'SINGLE',
    ballotCount: 2, resultsVisible: true,
    options: [
      { optionId: 10, label: '금요일', voteCount: 2,
        voters: [{ memberId: 2, nickname: 'Alice' }, { memberId: 3, nickname: 'Bob' }] },
      { optionId: 11, label: '토요일', voteCount: 0, voters: [] },
    ],
  })
  await screen.findByRole('heading', { name: '선택지 투표' })
  expect(screen.getByText('총 2명 응답')).toBeInTheDocument()
  expect(screen.getByText('응답자: Alice, Bob')).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: /금요일/ })).toBeEnabled()
})

it('익명 투표 마감 후에도 응답자 신원 없이 집계만 표시하며 응답은 차단한다', async () => {
  setup({ ...base, closed: true, resultsVisible: true, ballotCount: 3,
    options: [
      { optionId: 10, label: '금요일', voteCount: 2, voters: [] },
      { optionId: 11, label: '토요일', voteCount: 1, voters: [] },
    ],
  })
  await screen.findByRole('heading', { name: '선택지 투표' })
  expect(screen.getByText('총 3명 응답')).toBeInTheDocument()
  expect(screen.getByRole('checkbox', { name: /금요일/ })).toBeDisabled()
  expect(screen.queryByRole('button', { name: '투표하기' })).not.toBeInTheDocument()
  expect(screen.queryByText(/응답자:/)).not.toBeInTheDocument()
})

it('서버 투표 응답 후 UI에 새로운 내 선택이 반영된다', async () => {
  setup({ ...base, visibility: 'PUBLIC', selectionMode: 'SINGLE', resultsVisible: true,
    ballotCount: 0, options: base.options.map(o => ({ ...o, voteCount: 0 })),
  })
  await screen.findByRole('heading', { name: '선택지 투표' })
  await userEvent.click(screen.getByRole('radio', { name: /토요일/ }))
  await userEvent.click(screen.getByRole('button', { name: '투표하기' }))
  await waitFor(() => expect(screen.getByRole('radio', { name: /토요일/ })).toBeChecked())
})
