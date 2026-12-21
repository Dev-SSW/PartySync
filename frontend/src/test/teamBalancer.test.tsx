import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PartyGames } from '../features/games/PartyGames'

const session={groupId:1,token:'G'.repeat(43),name:'Games',revision:'balance-test'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'balance-test']}),
}))

function setup() {
  const fetch=vi.fn(async (url:string,init:RequestInit={})=>{
    if(!url.includes('/groups/1/chat/messages') || init.method!=='POST') throw Error('Unexpected '+url)
    const body=JSON.parse(init.body as string) as { content:string;clientMessageId:string }
    return new Response(JSON.stringify({messageId:41,content:body.content,createdAt:'2026-12-07T10:00:00Z'}),{status:201})
  })
  vi.stubGlobal('fetch',fetch)
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  render(<QueryClientProvider client={client}><PartyGames/></QueryClientProvider>)
  return {fetch}
}
async function openBalancer() {
  await userEvent.click(screen.getByRole('button',{name:'팀 밸런서'}))
  expect(screen.getByRole('region',{name:'팀 밸런서'})).toBeInTheDocument()
}
async function makeTeams() {
  await userEvent.click(screen.getByRole('button',{name:'예시 입력'}))
  await userEvent.click(screen.getByRole('button',{name:'팀 자동 구성하기'}))
}

it('파티 라운지의 기존 놀이 탭을 유지하면서 팀 밸런서로 전환한다',async()=>{
  setup()
  expect(screen.getByRole('button',{name:'돌림판'})).toBeInTheDocument()
  expect(screen.getByRole('button',{name:'사다리 타기'})).toBeInTheDocument()
  await openBalancer()
  expect(screen.getByRole('region',{name:'참가자 입력'})).toBeInTheDocument()
  expect(screen.getAllByRole('textbox',{name:/참가자 \d+ 이름/})).toHaveLength(10)
  expect(screen.getByRole('complementary',{name:'팀 밸런서 이용 안내'})).toBeInTheDocument()
  expect(screen.queryByText('결과 기록')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button',{name:'사다리 타기'}))
  expect(screen.getByRole('region',{name:'사다리 설정'})).toBeInTheDocument()
})

it('이름 검증, 마스터 이상의 단계 비활성화, 초기화가 정상 동작한다',async()=>{
  setup()
  await openBalancer()
  await userEvent.click(screen.getByRole('button',{name:'팀 자동 구성하기'}))
  expect(screen.getByRole('alert')).toHaveTextContent(/10명의 이름/)
  await userEvent.selectOptions(screen.getByRole('combobox',{name:'참가자 1 티어'}),'MASTER')
  expect(screen.getByRole('combobox',{name:'참가자 1 단계'})).toBeDisabled()
  await userEvent.selectOptions(screen.getByRole('combobox',{name:'참가자 1 티어'}),'GOLD')
  expect(screen.getByRole('combobox',{name:'참가자 1 단계'})).not.toBeDisabled()
  await userEvent.click(screen.getByRole('button',{name:'예시 입력'}))
  expect(screen.getByRole('textbox',{name:'참가자 1 이름'})).toHaveValue('참가자 1')
  await userEvent.click(screen.getByRole('button',{name:'입력 초기화'}))
  expect(screen.getByRole('textbox',{name:'참가자 1 이름'})).toHaveValue('')
})

it('결과에서 두 팀이 5명씩이며 다시 나누기·교환·편집 시 입력을 보존한다',async()=>{
  setup()
  await openBalancer()
  await makeTeams()
  const blue=screen.getByRole('region',{name:'블루팀'})
  const red=screen.getByRole('region',{name:'레드팀'})
  expect(within(blue).getAllByRole('listitem')).toHaveLength(5)
  expect(within(red).getAllByRole('listitem')).toHaveLength(5)
  expect(screen.getByRole('status',{name:'팀 밸런스 평가'})).toHaveTextContent(/126개/)
  const firstTeam=within(blue).getAllByRole('listitem').map(li=>li.textContent)
  await userEvent.click(screen.getByRole('button',{name:'팀 교환'}))
  expect(within(red).getAllByRole('listitem').map(li=>li.textContent)).toEqual(firstTeam)
  const reroll=screen.getByRole('button',{name:'다시 나누기'})
  if(!reroll.hasAttribute('disabled')) {
    await userEvent.click(reroll)
    expect(within(blue).getAllByRole('listitem')).toHaveLength(5)
  }
  await userEvent.click(screen.getByRole('button',{name:'참가자 수정'}))
  expect(screen.getByRole('textbox',{name:'참가자 1 이름'})).toHaveValue('참가자 1')
})

it('결과는 자동 전송되지 않고 채팅 공유를 누른 뒤 한 번만 전송한다',async()=>{
  const {fetch}=setup()
  await openBalancer()
  await makeTeams()
  expect(fetch).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button',{name:'채팅에 공유'}))
  await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1))
  const payload=JSON.parse(fetch.mock.calls[0][1]?.body as string) as {content:string;clientMessageId:string}
  expect(payload.content).toContain('[파티 놀이 · 팀 밸런서]')
  expect(payload.content).toMatch(/블루팀 · 평균[^\n]*\n• 참가자/)
  expect(payload.content).toMatch(/레드팀 · 평균[^\n]*\n• 참가자/)
  expect(payload.content.length).toBeLessThanOrEqual(500)
  expect(payload.clientMessageId).toMatch(/^[0-9a-f-]{36}$/)
  expect(await screen.findByRole('button',{name:'공유됨'})).toBeDisabled()
  expect(fetch).toHaveBeenCalledTimes(1)
})
