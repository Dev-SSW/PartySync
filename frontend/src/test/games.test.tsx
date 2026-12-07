import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PartyGames } from '../features/games/PartyGames'
import { generateLadder, ladderPath, randomBelow, shareText, wheelTarget } from '../features/games/logic'

const session={groupId:1,token:'G'.repeat(43),name:'Games',revision:'game-test'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'game-test']}),
}))
function setup() {
 const fetch=vi.fn(async (url:string,init:RequestInit={})=>{
   if(!url.includes('/groups/1/chat/messages') || init.method!=='POST') throw new Error('Unexpected request '+url)
   const body=JSON.parse(init.body as string) as { content:string;clientMessageId:string }
   return new Response(JSON.stringify({messageId:7,content:body.content,createdAt:'2026-12-06T11:00:00Z'}),
     {status:201})
 })
 vi.stubGlobal('fetch',fetch)
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 render(<QueryClientProvider client={client}><PartyGames/></QueryClientProvider>)
 return {fetch}
}

it('2~12 돌림판 정수 추첨은 유효 인덱스와 정확한 포인터 각도를 반환한다',()=>{
 for(let n=2;n<=12;n++)for(let i=0;i<60;i++) {
   const picked=randomBelow(n)
   expect(picked).toBeGreaterThanOrEqual(0)
   expect(picked).toBeLessThan(n)
   const angle=wheelTarget(180,picked,n)
   const rotatedCenter=(angle+(picked+.5)*360/n)%360
   expect(Math.min(rotatedCenter,360-rotatedCenter)).toBeLessThan(0.001)
 }
 expect(()=>randomBelow(0)).toThrow()
 expect(()=>wheelTarget(0,10,3)).toThrow()
})

it('사다리는 참가자마다 정확히 하나의 고유 결과를 배정하고 경로 끝이 일치한다',()=>{
 for(let count=2;count<=8;count++) {
   const participants=Array.from({length:count},(_,i)=>'P'+i)
   const outcomes=Array.from({length:count},(_,i)=>'R'+i)
   for(let iteration=0;iteration<7;iteration++) {
     const ladder=generateLadder(participants,outcomes)
     expect([...ladder.endColumns].sort((a,b)=>a-b)).toEqual(participants.map((_,i)=>i))
     for(let i=0;i<count;i++) {
       const path=ladderPath(ladder,i)
       const expectedX=(ladder.endColumns[i]+1)*1000/(count+1)
       expect(path.at(-1)?.x).toBeCloseTo(expectedX)
       expect(path.at(-1)?.y).toBe(540)
     }
     for(const row of ladder.rungs)for(const col of row)
       expect(row.includes(col+1)).toBe(false)
   }
 }
 expect(()=>generateLadder(['A','B'],['only one'])).toThrow()
})

it('결과는 사용자 확인 전 공유되지 않고 명시적으로 채팅에 전송한다',async()=>{
 const {fetch}=setup()
 await userEvent.click(screen.getByRole('button',{name:'사다리 타기'}))
 await userEvent.click(screen.getByRole('button',{name:'시작'}))
 expect(screen.getByRole('img',{name:'랜덤 사다리 연결'})).toBeInTheDocument()
 expect(fetch).not.toHaveBeenCalled()
 await userEvent.click(screen.getByRole('button',{name:'참가자 1 결과 확인'}))
 await screen.findByText(/사다리 결과: 참가자 1/,{},{timeout:4000})
 expect(fetch).not.toHaveBeenCalled()
 await userEvent.click(screen.getByRole('button',{name:'채팅에 공유'}))
 await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(1))
 const sent=fetch.mock.calls[0]
 const payload=JSON.parse(sent[1]?.body as string) as {content:string;clientMessageId:string}
 expect(payload.content).toMatch(/파티 놀이 · 사다리/)
 expect(payload.content).toMatch(/참가자 1/)
 expect(payload.clientMessageId).toMatch(/^[0-9a-f-]{36}$/)
 await screen.findByRole('button',{name:'공유됨'})
 expect(screen.getByText(/결과는 현재 화면에만 저장/)).toBeInTheDocument()
})

it('부정확한 사다리 입력은 생성하지 않고 안내한다',async()=>{
 setup()
 await userEvent.click(screen.getByRole('button',{name:'사다리 타기'}))
 await userEvent.clear(screen.getByRole('textbox',{name:'참가자 2'}))
 await userEvent.click(screen.getByRole('button',{name:'시작'}))
 expect(await screen.findByRole('alert')).toHaveTextContent(/사다리는 서로 다른 참가자/)
 expect(screen.queryByRole('img',{name:'랜덤 사다리 연결'})).not.toBeInTheDocument()
})

it('공유 문구는 500자를 넘지 않는다',()=>{
 expect(shareText('ladder','a'.repeat(1000)).length).toBe(500)
 expect(shareText('wheel','당첨')).toContain('돌림판')
})


it('사다리 입력이 바뀌면 이전 경로를 제거하고 같은 사람을 반복 클릭해도 중복 기록하지 않는다',async()=>{
 setup()
 await userEvent.click(screen.getByRole('button',{name:'사다리 타기'}))
 await userEvent.click(screen.getByRole('button',{name:'시작'}))
 expect(screen.getByRole('img',{name:'랜덤 사다리 연결'})).toBeInTheDocument()
 await userEvent.click(screen.getByRole('button',{name:'참가자 1 결과 확인'}))
 await userEvent.click(screen.getByRole('button',{name:'참가자 1 결과 확인'}))
 await waitFor(()=>expect(screen.getAllByRole('button',{name:'채팅에 공유'})).toHaveLength(1),{timeout:4000})
 await userEvent.type(screen.getByRole('textbox',{name:'참가자 1'}),' 추가')
 expect(screen.queryByRole('img',{name:'랜덤 사다리 연결'})).not.toBeInTheDocument()
 await userEvent.click(screen.getByRole('button',{name:'시작'}))
 expect(screen.getByRole('img',{name:'랜덤 사다리 연결'})).toBeInTheDocument()
})


it('2명 사다리의 가로줄 홀짝은 양쪽 결과 배정을 모두 만들 수 있다',()=>{
 const random=vi.spyOn(crypto,'getRandomValues')
 try {
   random.mockImplementation(array=>{
     if(array instanceof Uint32Array)array[0]=1
     return array
   })
   const noSwap=generateLadder(['A','B'],['승','패'])
   expect(noSwap.endColumns).toEqual([0,1])
   let draws=0
   random.mockImplementation(array=>{
     if(array instanceof Uint32Array)array[0]=draws++===0?0:1
     return array
   })
   const oneSwap=generateLadder(['A','B'],['승','패'])
   expect(oneSwap.endColumns).toEqual([1,0])
   expect(ladderPath(oneSwap,0).at(-1)?.x).toBeCloseTo(2*1000/3)
 } finally {random.mockRestore()}
})

it('선택한 사다리 경로가 먼저 그려지고 결과는 완료 뒤 공개된다',async()=>{
 setup()
 await userEvent.click(screen.getByRole('button',{name:'사다리 타기'}))
 await userEvent.click(screen.getByRole('button',{name:'시작'}))
 await userEvent.click(screen.getByRole('button',{name:'참가자 1 결과 확인'}))
 expect(screen.getByText('경로를 따라 결과 확인 중…')).toBeInTheDocument()
 expect(screen.queryByText(/사다리 결과: 참가자 1/)).not.toBeInTheDocument()
 const trace=document.querySelector('.ladder-highlight-path') as SVGPolylineElement
 expect(trace).not.toBeNull()
 expect(trace.getAttribute('stroke-dasharray')).toBeTruthy()
 // The full results are available separately without waiting for the path.
 await userEvent.click(screen.getByText('전체 결과 보기 (즉시)'))
 expect(screen.getByText(/참가자 1 →/)).toBeInTheDocument()
 await screen.findByText(/사다리 결과: 참가자 1/,{},{timeout:4000})
 expect(trace.getAttribute('stroke-dashoffset')).toBe('0')
})

it('시작 후에도 사다리 설정 입력과 시작 버튼을 유지하고 별도 화면 영역에 생성한다',async()=>{
 setup()
 await userEvent.click(screen.getByRole('button',{name:'사다리 타기'}))
 const settings=screen.getByRole('region',{name:'사다리 설정'})
 const visual=screen.getByRole('region',{name:'사다리 화면'})
 const input=screen.getByRole('textbox',{name:'참가자 1'})
 await userEvent.type(input,' 수정')
 await userEvent.click(screen.getByRole('button',{name:'시작'}))
 expect(settings).toBeVisible()
 expect(input).toBeVisible()
 expect(input).toHaveValue('참가자 1 수정')
 expect(settings).toContainElement(screen.getByRole('button',{name:'시작'}))
 expect(visual).toContainElement(screen.getByRole('img',{name:'랜덤 사다리 연결'}))
 expect(settings.parentElement).toBe(visual.parentElement)
 expect(settings.nextElementSibling).toBe(visual)
})
