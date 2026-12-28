import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../App'
import { AuthProvider } from '../features/member/Auth'
import { writeSessions } from '../features/member/storage'
import { storeAccount } from '../features/account/accountStorage'

const memberA='A'.repeat(43), memberB='B'.repeat(43)
const accountToken='u_'+'K'.repeat(43)
const fixture={ id:44, kind:'REPORT', category:'ABUSE', title:'파티 B 신고',
 content:'비회원 파티 B에서 작성했습니다.', status:'RECEIVED', groupId:2,
 targetType:'POST', targetId:12, response:null, createdAt:'2026-12-01T10:00:00Z', updatedAt:'2026-12-01T10:00:00Z' }
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status})

function setup(path:string, loggedIn=false){
 writeSessions([
  {groupId:1,name:'파티 A',token:memberA,revision:'A'},
  {groupId:2,name:'파티 B',token:memberB,revision:'B'},
 ])
 if(loggedIn)storeAccount({token:accountToken,user:{userId:1,loginId:'registered',createdAt:'2026-11-01T00:00:00Z'},expiresAt:'2030-01-01T00:00:00Z',revision:'one'})
 const fetchMock=vi.fn().mockImplementation(async(url:string,init?:RequestInit)=>{
  if(url.endsWith('/auth/refresh'))return json({},401)
  if(url.endsWith('/account/me'))return json({userId:1,loginId:'registered',createdAt:'2026-11-01T00:00:00Z'})
  if(url.endsWith('/members/me'))return json({memberId:22,groupId:2,nickname:'B 파티원',role:'MEMBER'})
  if(url.endsWith('/groups/2/members/me'))return json({memberId:22,groupId:2,nickname:'B 파티원',role:'MEMBER'})
  if(url.endsWith('/groups/2'))return json({groupId:2,name:'파티 B',description:'',memberCount:1,createdAt:'2026-12-01T00:00:00Z'})
  if(url.endsWith('/groups/2/members'))return json([
    {memberId:22,nickname:'B 파티원',role:'MEMBER',joinedAt:'2026-11-01T00:00:00Z'},
    {memberId:23,nickname:'신고 대상',role:'OWNER',joinedAt:'2026-11-02T00:00:00Z'},
  ])
  if(url.endsWith('/service/notices'))return json([])
  if(url.endsWith('/service/tickets') && init?.method==='POST') {
    const body=JSON.parse(String(init.body)) as {kind:'INQUIRY'|'REPORT'|'PRIVACY';category:string;title:string;content:string;groupId?:number}
    return json({...fixture,id:45,...body,targetType:null,targetId:null},201)
  }
  if(url.endsWith('/service/tickets'))return json([fixture])
  if(url.endsWith('/service/tickets/44'))return json(fixture)
  return json({},404)
 })
 vi.stubGlobal('fetch',fetchMock)
 const router=createMemoryRouter(routes,{initialEntries:[path]})
 const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
 render(<QueryClientProvider client={client}><AuthProvider><RouterProvider router={router}/></AuthProvider></QueryClientProvider>)
 return {fetchMock,router}
}

describe('고객지원 파티 인증 문맥',()=>{
 it.each([
  ['/support/44?groupId=99','로그인 또는 참여 중인 파티의 인증정보가 있어야 상세 내역을 확인할 수 있습니다.'],
  ['/support/invalid','문의·신고 번호를 확인해 주세요.'],
  ['/support/99?groupId=2','문의·신고 내역을 찾을 수 없습니다.'],
 ])('권한 또는 조회 조건이 맞지 않는 상세 주소 %s에서 안내가 표시된다',async(path,message)=>{
  setup(path)
  await screen.findByText(message)
 })
 it('복수 비회원 파티의 문의 목록·상세·메뉴 이동에서 선택된 파티를 유지한다',async()=>{
  const {fetchMock,router}=setup('/support?groupId=2')
  const ticket=await screen.findByRole('link',{name:/파티 B 신고/})
  expect(screen.getByRole('link',{name:'문의하기'})).toHaveAttribute('href','/support/new?groupId=2')
  await userEvent.click(ticket)
  await screen.findByRole('heading',{name:'문의·신고 상세'})
  expect(router.state.location.pathname+router.state.location.search).toBe('/support/44?groupId=2')
  expect(within(screen.getByRole('navigation',{name:'고객지원 메뉴'})).getByRole('link',{name:'문의·신고'})).toHaveAttribute('href','/support?groupId=2')
  await waitFor(()=>expect(fetchMock.mock.calls.filter((call)=>String(call[0]).endsWith('/service/tickets')||String(call[0]).endsWith('/service/tickets/44')).length).toBeGreaterThanOrEqual(2))
  for(const [url,init] of fetchMock.mock.calls){
   if(url.endsWith('/service/tickets')||url.endsWith('/service/tickets/44'))
    expect(init.headers.Authorization).toBe('Bearer '+memberB)
  }
 })
 it('로그인 상태에서 명시된 비회원 파티의 신고 상세는 계정 토큰 대신 해당 파티 토큰을 쓴다',async()=>{
  const {fetchMock}=setup('/support/44?groupId=2',true)
  await screen.findByRole('heading',{name:'문의·신고 상세'})
  await screen.findByText(fixture.title)
  await waitFor(()=>expect(fetchMock.mock.calls.some((call)=>String(call[0]).endsWith('/service/tickets/44'))).toBe(true))
  const detail=fetchMock.mock.calls.find((call)=>String(call[0]).endsWith('/service/tickets/44'))
  expect(detail?.[1]?.headers?.Authorization).toBe('Bearer '+memberB)
 })
 it('파티 B의 공통 footer에서 고객지원에 진입해도 B 토큰을 유지한다',async()=>{
  const {fetchMock,router}=setup('/groups/2/help')
  const link=within(await screen.findByRole('navigation',{name:'서비스 안내'})).getByRole('link',{name:'문의·신고'})
  expect(link).toHaveAttribute('href','/support?groupId=2')
  await userEvent.click(link)
  await screen.findByRole('heading',{name:'어떤 도움이 필요하신가요?'})
  expect(router.state.location.pathname+router.state.location.search).toBe('/support?groupId=2')
  await waitFor(()=>expect(fetchMock.mock.calls.some(([url])=>String(url).endsWith('/service/tickets'))).toBe(true))
  for(const [url,init] of fetchMock.mock.calls){
   if(String(url).endsWith('/service/tickets'))expect(init.headers.Authorization).toBe('Bearer '+memberB)
  }
 })
 it('문의와 신고 진입을 분리하고 이메일 주소 복사를 제공한다',async()=>{
  setup('/support?groupId=2')
  expect(screen.getByRole('link',{name:'문의하기'})).toHaveAttribute('href','/support/new?groupId=2')
  expect(screen.getByRole('link',{name:'신고하기'})).toHaveAttribute('href','/support/report?groupId=2')
  expect(screen.getByRole('textbox',{name:'문의 이메일 주소'})).toHaveValue('partysync2@gmail.com')
  expect(screen.getByRole('button',{name:'주소 복사'})).toBeInTheDocument()
 })
 it('로그인 계정이 있어도 파티 B에서 일반 신고 시 B 토큰과 파티 ID를 전송한다',async()=>{
  const user=userEvent.setup()
  const {fetchMock,router}=setup('/support?groupId=2',true)
  await user.click(screen.getByRole('link',{name:'신고하기'}))
  await screen.findByRole('dialog',{name:'신고 작성'})
  await user.type(screen.getByRole('textbox',{name:'신고 제목'}),'파티 운영정책 위반 신고')
  await user.type(screen.getByRole('textbox',{name:'신고 사유 및 설명'}),'파티 B에서 발생한 문제입니다.')
  await user.click(screen.getByRole('button',{name:'신고 제출'}))
  await waitFor(()=>expect(fetchMock.mock.calls.some(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST')).toBe(true))
  const post=fetchMock.mock.calls.find(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST')!
  expect(post[1].headers.Authorization).toBe('Bearer '+memberB)
  expect(JSON.parse(String(post[1].body))).toMatchObject({kind:'REPORT',category:'ABUSE',groupId:2})
  expect(JSON.parse(String(post[1].body))).not.toHaveProperty('targetId')
  await waitFor(()=>expect(router.state.location.pathname+router.state.location.search).toBe('/support/45?groupId=2'))
 })
 it('계정 로그인 후 전체 서비스 신고는 파티 정보 없이 계정 토큰으로 전송한다',async()=>{
  const user=userEvent.setup()
  const {fetchMock}=setup('/support/report',true)
  await screen.findByRole('dialog',{name:'신고 작성'})
  await waitFor(()=>expect(fetchMock.mock.calls.some(([url])=>String(url).endsWith('/account/me'))).toBe(true))
  await user.type(screen.getByRole('textbox',{name:'신고 제목'}),'서비스 전체 신고')
  await user.type(screen.getByRole('textbox',{name:'신고 사유 및 설명'}),'계정으로 접수하는 신고입니다.')
  await user.click(screen.getByRole('button',{name:'신고 제출'}))
  await waitFor(()=>expect(fetchMock.mock.calls.some(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST')).toBe(true))
  const post=fetchMock.mock.calls.find(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST')!
  expect(post[1].headers.Authorization).toBe('Bearer '+accountToken)
  expect(JSON.parse(String(post[1].body))).not.toHaveProperty('groupId')
 })
 it('파티 B 서비스 정보·이용약관 경유 시 파티 문맥이 유지된다',async()=>{
  const user=userEvent.setup()
  const {router}=setup('/groups/2/help')
  await user.click(within(await screen.findByRole('navigation',{name:'서비스 안내'})).getByRole('link',{name:'서비스 정보'}))
  expect(router.state.location.pathname+router.state.location.search).toBe('/service-info?groupId=2')
  await user.click(within(screen.getByRole('main')).getByRole('link',{name:/서비스 이용약관/}))
  expect(router.state.location.pathname+router.state.location.search).toBe('/legal/terms?groupId=2')
  await user.click(within(screen.getByRole('main')).getByRole('link',{name:'서비스 정보'}))
  expect(router.state.location.pathname+router.state.location.search).toBe('/service-info?groupId=2')
  await user.click(within(screen.getByRole('main')).getByRole('link',{name:'문의·신고'}))
  expect(router.state.location.pathname+router.state.location.search).toBe('/support?groupId=2')
 })
 it('문의 작성은 고객지원 화면 위의 모달로 표시되고 취소하면 목록으로 돌아간다',async()=>{
  const user=userEvent.setup()
  const {router}=setup('/support?groupId=2')
  await user.click(screen.getByRole('link',{name:'문의하기'}))
  const dialog=await screen.findByRole('dialog',{name:'문의 작성'})
  expect(router.state.location.pathname).toBe('/support/new')
  expect(within(dialog).getByRole('textbox',{name:'제목'})).toBeInTheDocument()
  await user.click(within(dialog).getByRole('button',{name:'취소'}))
  expect(router.state.location.pathname+router.state.location.search).toBe('/support?groupId=2')
  expect(screen.queryByRole('dialog',{name:'문의 작성'})).not.toBeInTheDocument()
 })
 it('일반 신고 모달을 닫아도 입력이 제출되지 않는다',async()=>{
  const user=userEvent.setup()
  vi.spyOn(window,'confirm').mockReturnValue(true)
  const {fetchMock,router}=setup('/support?groupId=2')
  await user.click(screen.getByRole('link',{name:'신고하기'}))
  const dialog=await screen.findByRole('dialog',{name:'신고 작성'})
  await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'작성 중이던 신고')
  await user.click(within(dialog).getByRole('button',{name:'닫기'}))
  expect(router.state.location.pathname).toBe('/support')
  expect(fetchMock.mock.calls.some(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST')).toBe(false)
 })
 it('문의 작성 중 이탈 확인을 취소하면 입력값이 유지되며 저장을 누르면 정상 제출된다',async()=>{
  const user=userEvent.setup(), confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const {router,fetchMock}=setup('/support?groupId=2')
  await user.click(screen.getByRole('link',{name:'문의하기'}))
  const dialog=await screen.findByRole('dialog',{name:'문의 작성'})
  await user.type(within(dialog).getByRole('textbox',{name:'제목'}),'보존해야 하는 문의')
  await user.type(within(dialog).getByRole('textbox',{name:'내용'}),'아직 제출되지 않은 문의 내용입니다.')
  await user.click(within(dialog).getByRole('button',{name:'취소'}))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('문의 내용'))
  expect(router.state.location.pathname).toBe('/support/new')
  expect(within(dialog).getByRole('textbox',{name:'제목'})).toHaveValue('보존해야 하는 문의')
  expect(fetchMock.mock.calls.some(([url,options])=>String(url).endsWith('/service/tickets')&&options?.method==='POST')).toBe(false)
  await user.click(within(dialog).getByRole('button',{name:'문의 접수'}))
  await waitFor(()=>expect(router.state.location.pathname).toBe('/support/45'))
 })

 it('파티원 목록에서 다른 멤버를 직접 신고할 수 있고 자신은 신고 버튼이 없다',async()=>{
  const user=userEvent.setup()
  const {router}=setup('/groups/2/members')
  const button=await screen.findByRole('button',{name:'신고 대상 파티원 신고'})
  expect(screen.queryByRole('button',{name:'B 파티원 파티원 신고'})).not.toBeInTheDocument()
  await user.click(button)
  const dialog=await screen.findByRole('dialog',{name:'파티원 신고'})
  expect(within(dialog).getByText(/파티원: 신고 대상/)).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/groups/2/members')
  await user.click(within(dialog).getByRole('button',{name:'취소'}))
  expect(screen.queryByRole('dialog',{name:'파티원 신고'})).not.toBeInTheDocument()
 })
})

it('고객지원 홈에서 승인된 주요 문의·신고 카드와 개인정보 요청을 분리한다', async () => {
 setup('/support?groupId=2')
 expect(screen.getByRole('heading',{name:'어떤 도움이 필요하신가요?'})).toBeInTheDocument()
 expect(screen.getByRole('navigation',{name:'문의·신고 작성'})).toBeInTheDocument()
 expect(screen.getByRole('link',{name:/개인정보 정정·삭제 요청/})).toHaveAttribute('href','/support/new?groupId=2&kind=privacy')
 expect(screen.getByRole('heading',{name:'내 문의·신고 내역'})).toBeInTheDocument()
})

it('일반 신고의 유형 카드를 변경하면 CONTENT 유형으로 전송한다', async () => {
 const user=userEvent.setup()
 const {fetchMock}=setup('/support/report?groupId=2')
 const dialog=await screen.findByRole('dialog',{name:'신고 작성'})
 await user.click(within(dialog).getByRole('radio',{name:'콘텐츠 관련 문제'}))
 expect(within(dialog).getByRole('radio',{name:'콘텐츠 관련 문제'})).toBeChecked()
 await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'컨텐츠 신고')
 await user.type(within(dialog).getByRole('textbox',{name:'신고 사유 및 설명'}),'확인이 필요한 게시글입니다.')
 await user.click(within(dialog).getByRole('button',{name:'신고 제출'}))
 await waitFor(()=>expect(fetchMock.mock.calls.some(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST'&&JSON.parse(String(init.body)).category==='CONTENT')).toBe(true))
})

 it('대상 신고 초안이 있을 때 알림 이동을 취소하면 화면과 입력이 유지되고, 승인하면 이동한다',async()=>{
  const original = Object.getOwnPropertyDescriptor(navigator,'serviceWorker')
  const handlers=new Set<(event: MessageEvent)=>void>()
  const sw={
    addEventListener:vi.fn((_type:string,callback:(event:MessageEvent)=>void)=>handlers.add(callback)),
    removeEventListener:vi.fn((_type:string,callback:(event:MessageEvent)=>void)=>handlers.delete(callback))
  }
  Object.defineProperty(navigator,'serviceWorker',{configurable:true,value:sw})
  try {
    const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
    const {router}=setup('/groups/2/members')
    await userEvent.click(await screen.findByRole('button',{name:'신고 대상 파티원 신고'}))
    const dialog=await screen.findByRole('dialog',{name:'파티원 신고'})
    await userEvent.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'저장 전 신고 제목')
    await userEvent.type(within(dialog).getByRole('textbox',{name:'신고 사유 및 설명'}),'작성 중인 신고 내용')
    expect(handlers.size).toBeGreaterThan(0)
    const send=async()=>{
      await act(async()=>{
        handlers.forEach(handler=>handler({
          data:{type:'partysync:notification-navigation',path:'/groups/2/help'},
          ports:[{postMessage:vi.fn()}],
        } as unknown as MessageEvent))
      })
    }
    await send()
    await waitFor(()=>expect(confirm).toHaveBeenCalledWith(expect.stringContaining('대상 신고 내용')))
    expect(router.state.location.pathname).toBe('/groups/2/members')
    expect(within(dialog).getByRole('textbox',{name:'신고 제목'})).toHaveValue('저장 전 신고 제목')
    confirm.mockReturnValue(true)
    await send()
    await waitFor(()=>expect(router.state.location.pathname).toBe('/groups/2/help'))
    expect(screen.queryByRole('dialog',{name:'파티원 신고'})).not.toBeInTheDocument()
  } finally {
    if(original)Object.defineProperty(navigator,'serviceWorker',original)
    else Reflect.deleteProperty(navigator,'serviceWorker')
  }
 })
 it('대상 신고 모달 닫기는 입력 보존을 확인하고, 제출 성공 후에는 이동을 차단하지 않는다',async()=>{
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const user=userEvent.setup()
  const {router,fetchMock}=setup('/groups/2/members')
  await user.click(await screen.findByRole('button',{name:'신고 대상 파티원 신고'}))
  const dialog=await screen.findByRole('dialog',{name:'파티원 신고'})
  await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'파티원 신고 제목')
  await user.type(within(dialog).getByRole('textbox',{name:'신고 사유 및 설명'}),'신고 접수 검증 내용')
  await user.click(within(dialog).getByRole('button',{name:'취소'}))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('대상 신고 내용'))
  expect(within(dialog).getByRole('textbox',{name:'신고 제목'})).toHaveValue('파티원 신고 제목')
  await user.click(within(dialog).getByRole('button',{name:'신고 제출'}))
  await waitFor(()=>expect(router.state.location.pathname+router.state.location.search).toBe('/support/45?groupId=2'))
  expect(fetchMock.mock.calls.some(([url,init])=>String(url).endsWith('/service/tickets')&&init?.method==='POST')).toBe(true)
  expect(confirm).toHaveBeenCalledTimes(1)
 })

describe('개인정보 정정·삭제 요청 접수',()=>{
 it('파티 문맥을 유지하며 개인정보 유형으로 문의를 전송한다',async()=>{
   const {fetchMock}=setup('/support?groupId=2')
   await userEvent.click(screen.getByRole('link',{name:/개인정보 정정·삭제 요청/}))
   const dialog=await screen.findByRole('dialog',{name:'문의 작성'})
   expect(within(dialog).getByRole('combobox',{name:'문의 구분'})).toHaveValue('PRIVACY')
   expect(within(dialog).getByText(/접수일로부터 10일 이내/)).toBeInTheDocument()
   await userEvent.type(within(dialog).getByRole('textbox',{name:'제목'}),'내 게시글 개인정보 삭제')
   await userEvent.type(within(dialog).getByRole('textbox',{name:'내용'}),'파티 B 게시글에서 전화번호를 삭제해 주세요.')
   await userEvent.click(within(dialog).getByRole('button',{name:'문의 접수'}))
   await waitFor(()=>expect(fetchMock.mock.calls.some(([url,init])=>{
     if(!String(url).endsWith('/service/tickets')||init?.method!=='POST')return false
     const body=JSON.parse(String(init.body)) as {kind:string;category:string;title:string;groupId?:number}
     return body.kind==='PRIVACY'&&body.category==='PRIVACY'&&body.groupId===2&&body.title==='내 게시글 개인정보 삭제'
   })).toBe(true))
 })
})
