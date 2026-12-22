import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PollPanel } from '../features/board/PollPanel'
import type { PollResult } from '../features/board/pollApi'

const session = { groupId: 1, token: 'A'.repeat(43), name: 'Party', revision: 'board-poll' }
vi.mock('../features/member/Auth', () => ({
  useGroupSession: () => ({
    session, key: ['group',1,'board-poll'], me: { data: { memberId: 1, role: 'OWNER' } },
  }),
}))

const base: PollResult = {
  postId: 42, authorMemberId: 1, visibility: 'ANONYMOUS', selectionMode: 'MULTIPLE',
  closesAt: '2030-01-01T10:00:00Z', closed: false, resultsVisible: true,
  ballotCount: 0, myOptionIds: [],
  options: [
    { optionId: 10, label: '금요일', voteCount: 0, voters: [] },
    { optionId: 11, label: '토요일', voteCount: 0, voters: [] },
  ],
}
function setup(poll: PollResult, beforeVote?: Promise<void>) {
  let current = structuredClone(poll)
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'https://test.invalid').pathname
    if (path === '/api/groups/1/posts/42/poll' && (!init.method || init.method === 'GET'))
      return new Response(JSON.stringify(current), { status: 200 })
    if (path === '/api/groups/1/posts/42/poll/close' && init.method === 'PATCH') {
      current = { ...current, closed: true, closesAt: new Date().toISOString() }
      return new Response(JSON.stringify(current), { status: 200 })
    }
    if (path === '/api/groups/1/posts/42/poll/my-vote' && init.method === 'PUT') {
      await beforeVote
      const data = JSON.parse(init.body as string) as { optionIds: number[] }
      current = { ...current, myOptionIds: data.optionIds }
      return new Response(JSON.stringify(current), { status: 200 })
    }
    throw new Error('Unexpected URL: '+url)
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  render(<QueryClientProvider client={client}><PollPanel postId={42}/></QueryClientProvider>)
  return { fetch, client, updatePoll: (changes: Partial<PollResult>) => { current = {...current,...changes} } }
}

it('재조회로 집계가 바뀌어도 작성 중인 선택을 보존하고 저장 중에는 마감을 잠근다', async () => {
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const { client, updatePoll } = setup(base, gate)
  const friday = await screen.findByRole('checkbox', {name:/금요일/})
  await userEvent.click(friday)
  updatePoll({ballotCount: 3})
  await act(async()=>{ await client.invalidateQueries() })
  expect(await screen.findByText('총 3명 응답')).toBeInTheDocument()
  expect(friday).toBeChecked()
  await userEvent.click(screen.getByRole('button',{name:'투표하기'}))
  expect(screen.getByRole('button',{name:'투표 마감하기'})).toBeDisabled()
  release()
  await screen.findByRole('status')
})

it('마감 시각을 지나면 상세를 다시 읽고 최종 결과를 표시한다', async () => {
  const { updatePoll, fetch } = setup({...base,closesAt:new Date(Date.now()+650).toISOString()})
  await screen.findByText('진행 중')
  updatePoll({closed:true})
  expect(await screen.findByRole('heading',{name:'투표 결과'}, {timeout:2500})).toBeVisible()
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('익명 투표는 진행 중 집계만 공개하고 응답자 신원을 숨기며 내 응답을 저장한다', async () => {
  const { fetch } = setup(base)
  await screen.findByRole('heading', { name: '선택지 투표' })
  expect(screen.getByText('응답자 이름을 숨겨요.')).toBeInTheDocument()
  expect(screen.getByText('총 0명 응답')).toBeInTheDocument()
  expect(screen.queryByText(/응답자:/)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('checkbox', { name: /금요일/ }))
  await userEvent.click(screen.getByRole('checkbox', { name: /토요일/ }))
  await userEvent.click(screen.getByRole('button', { name: '투표하기' }))
  await screen.findByRole('status')
  expect(screen.getByRole('checkbox', { name: /금요일/ })).toBeChecked()
  expect(screen.getByRole('checkbox', { name: /토요일/ })).toBeChecked()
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
  expect(screen.queryByRole('checkbox', { name: /금요일/ })).not.toBeInTheDocument()
  expect(screen.getByRole('heading', { name: '투표 결과' })).toBeInTheDocument()
  expect(screen.getByText('2표')).toBeVisible()
  expect(screen.getByText('1표')).not.toBeVisible()
  await userEvent.click(screen.getByText('선택지 보기'))
  expect(screen.getByRole('listitem')).toHaveTextContent('토요일1표')
  expect(screen.getByText('1표')).toBeVisible()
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

it('투표 작성자·파티장이 마감하면 수정 버튼이 사라지고 결과가 유지된다', async () => {
  const { fetch } = setup({ ...base, ballotCount: 1,
    options: [{ optionId: 10, label: '금요일', voteCount: 1, voters: [] },
      { optionId: 11, label: '토요일', voteCount: 0, voters: [] }] })
  const confirmation = vi.spyOn(window, 'confirm').mockReturnValue(true)
  await screen.findByRole('heading', { name: '선택지 투표' })
  await userEvent.click(screen.getByRole('button', { name: '투표 마감하기' }))
  await waitFor(() => expect(screen.getByText(/투표가 마감되어/)).toBeInTheDocument())
  expect(confirmation).toHaveBeenCalled()
  expect(fetch.mock.calls.some(([,options]) => options?.method === 'PATCH')).toBe(true)
  expect(screen.getByText('총 1명 응답')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '투표하기' })).not.toBeInTheDocument()
})

it('날짜 선택지에 요일을 표시하고 총 득표에서 3표와 2표를 60%와 40%로 보여준다', async () => {
  setup({...base, ballotCount:3, options:[
    {optionId:10,label:'2030-01-01',voteCount:3,voters:[]},
    {optionId:11,label:'2030-01-02',voteCount:2,voters:[]},
  ]})
  const leader = (await screen.findByText('2030-01-01 (화)')).closest('.board-poll-choice')!
  const runnerUp = screen.getByText('2030-01-02 (수)').closest('.board-poll-choice')!
  expect(leader).toHaveClass('board-poll-leading')
  expect(leader.querySelector('.board-poll-track span')).toHaveStyle({width:'60%'})
  expect(runnerUp.querySelector('.board-poll-track span')).toHaveStyle({width:'40%'})
})
