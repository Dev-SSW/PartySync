import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PartyChat } from '../features/chat/PartyChat'
import type { ChatMessage } from '../features/chat/api'

const session = { groupId: 1, token: 'G'.repeat(43), name: 'Test party', revision: 'chat-ui' }
vi.mock('../features/member/Auth', () => ({
  useGroupSession: () => ({
    session, key: ['group', 1, session.revision],
    me: { data: { groupId: 1, memberId: 10, nickname: '현재 멤버', role: 'MEMBER' } },
  }),
}))

function setup({ mobile = false, messages = [] as ChatMessage[] } = {}) {
  const media = {
    matches: mobile, addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(),
  }
  vi.stubGlobal('matchMedia', vi.fn(() => media))
  const stored = [...messages]
  let read = 0
  const make = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
  const fetch = vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'https://test.invalid')
    if (path.pathname === '/api/groups/1/chat/unread-count') {
      return make({ count: stored.filter(m => m.messageId > read && m.authorMemberId !== 10).length })
    }
    if (path.pathname === '/api/groups/1/chat/messages/state') {
      const { messageIds } = JSON.parse(init.body as string) as { messageIds: number[] }
      return make(stored.filter(m => messageIds.includes(m.messageId))
        .map(({ messageId, authorNickname }) => ({ messageId, authorNickname })))
    }
    if (path.pathname === '/api/groups/1/chat/messages') {
      if (init.method === 'POST') {
        const data = JSON.parse(init.body as string) as { content: string; clientMessageId: string }
        const message: ChatMessage = {
          messageId: (stored.at(-1)?.messageId || 0) + 1,
          groupId: 1, authorMemberId: 10, authorNickname: '현재 멤버',
          content: data.content, createdAt: '2026-12-06T10:50:00Z',
        }
        stored.push(message)
        return make(message, 201)
      }
      const before = Number(path.searchParams.get('before') || Infinity)
      const after = Number(path.searchParams.get('after') || 0)
      const selection = stored.filter(m => m.messageId < before && m.messageId > after)
      const sorted = after ? selection.slice(0, 50) : selection.slice(-50)
      return make({
        content: sorted, hasMore: selection.length > 50,
        nextCursor: sorted.length ? (after ? sorted.at(-1)?.messageId : sorted[0].messageId) : null,
      })
    }
    if (path.pathname === '/api/service/tickets' && init.method === 'POST') {
      return make({id:51,...JSON.parse(init.body as string)},201)
    }
    if (path.pathname === '/api/groups/1/chat/read' && init.method === 'PUT') {
      const data = JSON.parse(init.body as string) as { messageId: number }
      read = Math.max(data.messageId, read)
      return new Response(null, { status: 204 })
    }
    throw new Error('Unexpected chat request: ' + url)
  })
  vi.stubGlobal('fetch', fetch)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  // TargetReportDialog uses React Router's data-router navigation blocker.
  // Keep the chat fixture mounted across navigations to assert multiple report payloads.
  const router=createMemoryRouter([{path:'*',element:<><UnsavedNavigationGuard/><PartyChat/></>}],{initialEntries:['/groups/1']})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return { fetch, client, router, getMessages: () => stored, getRead: () => read }
}
function message(messageId: number, authorMemberId = 20, content = '채팅 '+messageId): ChatMessage {
  return { messageId, groupId: 1, authorMemberId, authorNickname: authorMemberId===10?'현재 멤버':'다른 멤버',
    content, createdAt:'2026-12-06T10:00:00Z' }
}

it('읽지 않은 수를 표시하고 패널에서 대화 조회·전송·읽음 처리한다', async () => {
  const { fetch, getMessages } = setup({ messages: [message(1,20,'모임 몇 시에 할까요?')] })
  await screen.findByRole('button', { name: '파티 대화방, 읽지 않은 메시지 1개' })
  await userEvent.click(screen.getByRole('button', { name: /파티 대화방/ }))
  const dialog = await screen.findByRole('dialog', { name: '파티 공용 대화방' })
  expect(await within(dialog).findByText('모임 몇 시에 할까요?')).toBeInTheDocument()
  await waitFor(() => expect(fetch.mock.calls.some(([url,init]) =>
    url.includes('/chat/read') && init?.method === 'PUT')).toBe(true))
  await userEvent.type(within(dialog).getByLabelText('메시지 작성'), '7시에 시작해요')
  await userEvent.click(within(dialog).getByRole('button', { name: '보내기' }))
  expect(await within(dialog).findByText('7시에 시작해요')).toBeInTheDocument()
  expect(getMessages()).toHaveLength(2)
  const send = fetch.mock.calls.find(([url,init]) =>
    url.endsWith('/chat/messages') && init?.method==='POST')!
  expect(JSON.parse(send[1]?.body as string).content).toBe('7시에 시작해요')
  expect(JSON.parse(send[1]?.body as string).clientMessageId).toMatch(/^[0-9a-f-]{36}$/)
  await userEvent.click(within(dialog).getByRole('button', { name: '파티 공용 대화방 닫기' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

it('열린 대화에서 만료된 메시지를 숨기고 기존 작성자 이름을 동기화한다', async () => {
  const { client, fetch, getMessages } = setup({ messages: [message(1, 20, '만료되는 대화'), message(2)] })
  await userEvent.click(await screen.findByRole('button', { name: /파티 대화방/ }))
  const dialog = await screen.findByRole('dialog', { name: '파티 공용 대화방' })
  expect(await within(dialog).findByText('만료되는 대화')).toBeInTheDocument()
  await waitFor(() => expect(fetch.mock.calls.some(([url]) => url.endsWith('/chat/messages/state'))).toBe(true))
  getMessages().splice(0, 2, { ...message(2), authorNickname: '탈퇴한 사용자' })
  await act(async () => { await client.invalidateQueries({ predicate: q => q.queryKey.at(-1) === 'state' }) })
  expect(await within(dialog).findByText('탈퇴한 사용자')).toBeInTheDocument()
  expect(within(dialog).queryByText('만료되는 대화')).not.toBeInTheDocument()
  expect(within(dialog).getByText('채팅 2')).toBeInTheDocument()
})

it('최신 50개를 먼저 표시한 뒤 이전 메시지를 커서로 조회한다', async () => {
  const { fetch } = setup({ messages: Array.from({ length: 53 }, (_, i) => message(i + 1)) })
  await userEvent.click(await screen.findByRole('button', { name: /파티 대화방/ }))
  const dialog = await screen.findByRole('dialog', { name: '파티 공용 대화방' })
  expect(within(dialog).queryByText('채팅 1')).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: '이전 메시지 50개 보기' }))
  expect(await within(dialog).findByText('채팅 1')).toBeInTheDocument()
  expect(fetch.mock.calls.some(([url]) => url.includes('before=4'))).toBe(true)
})

it('메시지 500자 제한과 XSS 문자열 텍스트 렌더링을 지킨다', async () => {
  setup({messages:[message(1,20,'<img src=x onerror=alert(1)>')]})
  await userEvent.click(await screen.findByRole('button', { name: /파티 대화방/ }))
  const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
  expect(await within(dialog).findByText('<img src=x onerror=alert(1)>')).toBeInTheDocument()
  expect(dialog.querySelector('img')).toBeNull()
  const field=within(dialog).getByLabelText('메시지 작성')
  await userEvent.type(field,'x'.repeat(502),{delay:0})
  expect(field).toHaveValue('x'.repeat(500))
}, 15000)

it('모바일에서 동일한 대화 기능을 바텀시트로 제공한다', async () => {
  setup({mobile:true,messages:[message(1)]})
  await userEvent.click(await screen.findByRole('button', { name: /파티 대화방/ }))
  const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
  expect(dialog).toHaveClass('bottom-sheet')
  expect(await within(dialog).findByText('채팅 1')).toBeInTheDocument()
})


it('대화방을 다시 열면 최신 메시지를 서버에서 조회하고 이전 캐시를 보여주지 않는다',async()=>{
 const {fetch,getMessages}=setup({messages:[message(1,20,'이전 대화')]})
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 let dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 expect(await within(dialog).findByText('이전 대화')).toBeInTheDocument()
 await userEvent.click(within(dialog).getByRole('button',{name:'파티 공용 대화방 닫기'}))
 await waitFor(()=>expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
 getMessages().splice(0,1,message(2,20,'새로운 대화'))
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 expect(await within(dialog).findByText('새로운 대화')).toBeInTheDocument()
 expect(within(dialog).queryByText('이전 대화')).not.toBeInTheDocument()
 const latestRequests=fetch.mock.calls.filter(([url]) =>
   url.includes('/chat/messages') && !url.includes('before=') && !url.includes('after='))
 expect(latestRequests.length).toBeGreaterThanOrEqual(2)
})


it('타인이 2번을 보낸 직후 본인 3번을 전송해도 2번을 건너뛰거나 읽음 처리하지 않는다',async()=>{
 const {fetch,client,getMessages}=setup({messages:[message(1,20,'첫 메시지')]})
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(dialog).findByText('첫 메시지')
 await waitFor(()=>expect(fetch.mock.calls.some(([url,init])=>
   url.includes('/chat/read')&&init?.method==='PUT'&&JSON.parse(init.body as string).messageId===1)).toBe(true))
 getMessages().push(message(2,20,'반드시 표시해야 하는 2번 메시지'))
 await userEvent.type(within(dialog).getByLabelText('메시지 작성'),'본인 3번 메시지')
 await userEvent.click(within(dialog).getByRole('button',{name:'보내기'}))
 await within(dialog).findByText('본인 3번 메시지')
 expect(fetch.mock.calls.some(([url,init])=>
   url.includes('/chat/read')&&init?.method==='PUT'&&JSON.parse(init.body as string).messageId===3)).toBe(false)
 void client.invalidateQueries({queryKey:['group',1,session.revision,'chat','delta']})
 expect(await within(dialog).findByText('반드시 표시해야 하는 2번 메시지')).toBeInTheDocument()
 await waitFor(()=>expect(fetch.mock.calls.some(([url,init])=>
   url.includes('/chat/read')&&init?.method==='PUT'&&JSON.parse(init.body as string).messageId===3)).toBe(true))
 expect(fetch.mock.calls.some(([url])=>url.includes('/chat/messages?')&&url.includes('after=1'))).toBe(true)
})

it('빈 대화방에서 Tab 및 Shift+Tab으로 닫기 버튼과 입력란을 이동할 수 있다',async()=>{
 setup()
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 const close=within(dialog).getByRole('button',{name:'파티 공용 대화방 닫기'})
 const input=within(dialog).getByLabelText('메시지 작성')
 await waitFor(()=>expect(close).toHaveFocus())
 await userEvent.tab()
 expect(input).toHaveFocus()
 await userEvent.tab()
 expect(close).toHaveFocus()
 await userEvent.tab({shift:true})
 expect(input).toHaveFocus()
 await userEvent.type(input,'메시지')
 await userEvent.tab()
 expect(within(dialog).getByRole('button',{name:'보내기'})).toHaveFocus()
})

it('진행 중인 증분 페이지 응답이 닫힘 후 도착해도 다음 페이지를 요청하지 않는다',async()=>{
 const {client}=setup({messages:[message(1)]})
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(dialog).findByText('채팅 1')
 let release!: (response:Response)=>void
 const delayed=new Promise<Response>(resolve=>{release=resolve})
 const original=globalThis.fetch
 const intercepted=vi.fn((url:string,options:RequestInit={})=>{
   if(url.includes('after=1')) return delayed
   return original(url,options)
 })
 vi.stubGlobal('fetch',intercepted)
 void client.invalidateQueries({queryKey:['group',1,session.revision,'chat','delta']})
 await waitFor(()=>expect(intercepted.mock.calls.some(([url])=>url.includes('after=1'))).toBe(true))
 const activeCall=intercepted.mock.calls.find(([url])=>url.includes('after=1'))
 await userEvent.click(within(dialog).getByRole('button',{name:'파티 공용 대화방 닫기'}))
 await waitFor(()=>expect(activeCall?.[1]?.signal?.aborted).toBe(true))
 release(new Response(JSON.stringify({content:[message(2)],hasMore:true,nextCursor:2}),{status:200}))
 await new Promise(resolve=>setTimeout(resolve,0))
 expect(intercepted.mock.calls.some(([url])=>url.includes('after=2'))).toBe(false)
})


it('읽음 PUT 1회 실패 후 메시지 변동 없는 증분 조회에서 같은 커서를 재전송한다',async()=>{
 const {client,getRead}=setup({messages:[message(1)]})
 const original=globalThis.fetch
 let attempts=0
 let finishFirst!: (response:Response)=>void
 const firstRead=new Promise<Response>(resolve=>{finishFirst=resolve})
 const fetch=vi.fn((url:string,options:RequestInit={})=>{
   if(url.includes('/chat/read') && options.method==='PUT') {
     attempts++
     if(attempts===1)return firstRead
   }
   return original(url,options)
 })
 vi.stubGlobal('fetch',fetch)
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(dialog).findByText('채팅 1')
 await waitFor(()=>expect(attempts).toBe(1))
 // Initial delta poll has completed before the first PUT is rejected.
 await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.includes('after=1'))).toBe(true))
 await act(async()=>{finishFirst(new Response(JSON.stringify({code:'TEMP'}),{status:500}))})
 expect(attempts).toBe(1)
 await act(async()=>{await client.invalidateQueries({queryKey:['group',1,session.revision,'chat','delta']})})
 await waitFor(()=>expect(attempts).toBe(2))
 const readCalls=fetch.mock.calls.filter(([url,opts])=>url.includes('/chat/read') && opts?.method==='PUT')
 expect(readCalls.map(([,opts])=>JSON.parse(opts?.body as string).messageId)).toEqual([1,1])
 await waitFor(()=>expect(getRead()).toBe(1))
})

it('오래 걸린 읽음 실패는 새 커서 성공을 덮어쓰지 않고 요청이 직렬화된다',async()=>{
 const {client,getMessages,getRead}=setup({messages:[message(1)]})
 const original=globalThis.fetch
 let attempts=0
 let finishFirst!: (response:Response)=>void
 const firstRead=new Promise<Response>(resolve=>{finishFirst=resolve})
 const fetch=vi.fn((url:string,options:RequestInit={})=>{
   if(url.includes('/chat/read')&&options.method==='PUT'){
     attempts++
     if(attempts===1)return firstRead
   }
   return original(url,options)
 })
 vi.stubGlobal('fetch',fetch)
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(dialog).findByText('채팅 1')
 await waitFor(()=>expect(attempts).toBe(1))
 getMessages().push(message(2))
 await act(async()=>{await client.invalidateQueries({queryKey:['group',1,session.revision,'chat','delta']})})
 await within(dialog).findByText('채팅 2')
 // An older in-flight read cannot race with a newer acknowledgement.
 expect(attempts).toBe(1)
 await act(async()=>{finishFirst(new Response(JSON.stringify({code:'TEMP'}),{status:500}))})
 await act(async()=>{await client.invalidateQueries({queryKey:['group',1,session.revision,'chat','delta']})})
 await waitFor(()=>expect(attempts).toBe(2))
 const reads=fetch.mock.calls.filter(([url,opts])=>url.includes('/chat/read')&&opts?.method==='PUT')
 expect(reads.map(([,opts])=>JSON.parse(opts?.body as string).messageId)).toEqual([1,2])
 await waitFor(()=>expect(getRead()).toBe(2))
})

it('읽음 요청 중 패널을 닫으면 취소하고 재진입 시 최신 커서로 복구한다',async()=>{
 const {client}=setup({messages:[message(1)]})
 const original=globalThis.fetch
 let attempts=0
 let finishFirst!: (response:Response)=>void
 const firstRead=new Promise<Response>(resolve=>{finishFirst=resolve})
 const fetch=vi.fn((url:string,options:RequestInit={})=>{
   if(url.includes('/chat/read')&&options.method==='PUT'){
     attempts++
     if(attempts===1)return firstRead
   }
   return original(url,options)
 })
 vi.stubGlobal('fetch',fetch)
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const dialog=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(dialog).findByText('채팅 1')
 await waitFor(()=>expect(attempts).toBe(1))
 const firstRequest=fetch.mock.calls.find(([url,opts])=>url.includes('/chat/read')&&opts?.method==='PUT')
 await userEvent.click(within(dialog).getByRole('button',{name:'파티 공용 대화방 닫기'}))
 await waitFor(()=>expect(firstRequest?.[1]?.signal?.aborted).toBe(true))
 await act(async()=>{finishFirst(new Response(JSON.stringify({code:'TEMP'}),{status:500}))})
 await act(async()=>{await client.invalidateQueries({queryKey:['group',1,session.revision,'chat','delta']})})
 expect(attempts).toBe(1)
 await userEvent.click(await screen.findByRole('button',{name:/파티 대화방/}))
 await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await waitFor(()=>expect(attempts).toBe(2))
})

it('채팅 닉네임에서 사용자 신고와 해당 메시지 신고를 명확히 구분한다',async()=>{
 const user=userEvent.setup()
 const {fetch,router}=setup({messages:[message(41,20,'신고 대상 내용'),message(42,10,'내가 보낸 메시지')]})
 await user.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const panel=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(panel).findByText('신고 대상 내용')
 expect(within(panel).queryByRole('button',{name:'현재 멤버 신고 메뉴'})).not.toBeInTheDocument()
 const author=within(panel).getByRole('button',{name:'다른 멤버 신고 메뉴'})
 await user.click(author)
 const choices=await within(panel).findByRole('group',{name:'다른 멤버 신고 항목'})
 await user.click(within(choices).getByRole('button',{name:'이 사용자 신고'}))
 let dialog=await screen.findByRole('dialog',{name:'파티원 신고'})
 await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'사용자 신고')
 await user.type(within(dialog).getByRole('textbox',{name:'신고 사유 및 설명'}),'파티원 행동을 신고합니다')
 await user.click(within(dialog).getByRole('button',{name:'신고 제출'}))
 await waitFor(()=>expect(fetch.mock.calls.some(([url,opts])=>url.includes('/service/tickets')&&opts?.method==='POST')).toBe(true))
 let submissions=fetch.mock.calls.filter(([url,opts])=>url.includes('/service/tickets')&&opts?.method==='POST')
 expect(JSON.parse(submissions[0][1]?.body as string)).toMatchObject({targetType:'MEMBER',targetId:20,groupId:1})
 // A successful report navigates to support. The chat panel must close on that route change.
 await waitFor(()=>expect(router.state.location.pathname).toBe('/support/51'))
 await waitFor(()=>expect(screen.queryByRole('dialog',{name:'파티 공용 대화방'})).not.toBeInTheDocument())
 await act(async()=>{await router.navigate('/groups/1')})
 await user.click(await screen.findByRole('button',{name:/파티 대화방/}))
 const reopened=await screen.findByRole('dialog',{name:'파티 공용 대화방'})
 await within(reopened).findByText('신고 대상 내용')
 await user.click(within(reopened).getByRole('button',{name:'다른 멤버 신고 메뉴'}))
 await user.click(within(await within(reopened).findByRole('group',{name:'다른 멤버 신고 항목'})).getByRole('button',{name:'이 메시지 신고'}))
 dialog=await screen.findByRole('dialog',{name:'채팅 메시지 신고'})
 await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'메시지 신고')
 await user.type(within(dialog).getByRole('textbox',{name:'신고 사유 및 설명'}),'문제가 되는 채팅 메시지')
 await user.click(within(dialog).getByRole('button',{name:'신고 제출'}))
 await waitFor(()=>expect(fetch.mock.calls.filter(([url,opts])=>url.includes('/service/tickets')&&opts?.method==='POST')).toHaveLength(2))
 submissions=fetch.mock.calls.filter(([url,opts])=>url.includes('/service/tickets')&&opts?.method==='POST')
 expect(JSON.parse(submissions[1][1]?.body as string)).toMatchObject({targetType:'CHAT',targetId:41,groupId:1})
})
