
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom'
import { AdminNav } from '../pages/ServiceDesk'
import { AccountRestrictionGate, AdminAppeals, AdminMembers } from '../pages/AdminModeration'

vi.mock('../features/account/AccountAuth',()=>({
  useAccount:()=>({
    ready:true,restoring:false,
    account:{user:{userId:1,loginId:'admin',createdAt:'2026-12-01T00:00:00Z'}},
    credentials:{token:'u_'+'K'.repeat(43)},
  }),
}))
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status})
const member={userId:7,loginId:'game_member02',createdAt:'2026-11-01T00:00:00Z',
  lastLoginAt:'2026-12-12T00:00:00Z',restricted:true,restrictionId:29,reason:'ABUSE',endsAt:null,groups:2}
const appeal={ticketId:139,restrictionId:29,userId:7,loginId:'game_member02',content:'이용 제한 조치에 대해 재검토를 요청합니다.',
 status:'REVIEWING',response:null,createdAt:'2026-12-11T00:00:00Z'}
function mobile(value=true){
  vi.stubGlobal('matchMedia',()=>({matches:value,addEventListener:vi.fn(),removeEventListener:vi.fn()}))
}
function setup(path:string,withdrawal?:()=>Promise<Response>){
  const fetchMock=vi.fn(async(url:string,init?:RequestInit)=>{
    if(url.endsWith('/service/admin/me'))return json({isAdmin:true})
    if(url.includes('/service/admin/members?'))return json([member])
    if(url.endsWith('/service/admin/members/7/restrictions'))return json([])
    if(url.endsWith('/service/admin/members/7/withdrawal')&&withdrawal)return withdrawal()
    if(url.includes('/service/admin/appeals/page?'))return json({content:[appeal],page:0,size:50,totalElements:1,hasNext:false})
    if(url.endsWith('/service/admin/appeals/139/decision')&&init?.method==='POST')return json({...appeal,status:'RESOLVED',response:'처리되었습니다.'})
    return json({},404)
  })
  vi.stubGlobal('fetch',fetchMock)
  const router=createMemoryRouter([
    {path:'/admin/members',element:<AdminMembers/>},
    {path:'/admin/appeals',element:<AdminAppeals/>},
  ],{initialEntries:[path]})
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return {router,fetchMock}
}

describe('관리자 모바일 1차 UI',()=>{
  it('회원 탈퇴는 본인 확인과 일치하는 아이디 및 최종 확인 후 한 번만 보낸다',async()=>{
    mobile()
    let finish!: (response:Response)=>void
    const pending=new Promise<Response>(resolve=>{finish=resolve})
    const {fetchMock}=setup('/admin/members',()=>pending)
    await userEvent.click(await screen.findByRole('button',{name:/game_member02/}))
    await userEvent.click(screen.getByRole('button',{name:'회원 탈퇴 처리'}))
    const dialog=within(screen.getByRole('dialog',{name:'회원 탈퇴 처리'}))
    const next=dialog.getByRole('button',{name:'다음: 탈퇴 확인'})
    expect(next).toBeDisabled()
    await userEvent.type(dialog.getByLabelText('탈퇴 사유'),'본인 확인 후 접수된 회원 탈퇴 요청')
    await userEvent.type(dialog.getByLabelText('대상 아이디 재입력'),'game_member02')
    expect(next).toBeDisabled()
    await userEvent.click(dialog.getByRole('checkbox',{name:/본인 확인/}))
    await userEvent.click(next)
    expect(fetchMock.mock.calls.some(([url])=>url.endsWith('/withdrawal'))).toBe(false)
    await userEvent.dblClick(dialog.getByRole('button',{name:'최종 탈퇴 확인'}))
    expect(fetchMock.mock.calls.filter(([url])=>url.endsWith('/withdrawal'))).toHaveLength(1)
    await act(async()=>finish(new Response(null,{status:204})))
    expect(await screen.findByText('회원 탈퇴 처리가 완료되었습니다.')).toBeInTheDocument()
  })
  it('모바일에서는 현재 메뉴 선택 버튼만 표시하고 펼친 메뉴에서 다른 화면으로 이동한다',async()=>{
    mobile()
    render(<MemoryRouter initialEntries={['/admin/appeals']}><AdminNav/></MemoryRouter>)
    const trigger=screen.getByRole('button',{name:'관리자 메뉴 열기'})
    expect(trigger).toHaveTextContent('회원 관리 / 이의제기')
    expect(screen.queryByRole('navigation',{name:'관리자 메뉴'})).not.toBeInTheDocument()
    await userEvent.click(trigger)
    const menu=screen.getByRole('navigation',{name:'관리자 메뉴'})
    expect(within(menu).getAllByRole('link')).toHaveLength(5)
    expect(within(menu).getByRole('link',{name:/회원 관리/})).toHaveAttribute('aria-current','page')
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('navigation',{name:'관리자 메뉴'})).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()
    await userEvent.click(trigger)
    await userEvent.click(within(screen.getByRole('navigation',{name:'관리자 메뉴'})).getByRole('link',{name:/서비스 공지/}))
    expect(trigger).toHaveTextContent('서비스 공지')
    expect(trigger).toHaveAttribute('aria-expanded','false')
  })
  it('PC에는 기존 다섯 개 탭을 남기고 모바일 선택 메뉴는 제거한다',()=>{
    mobile(false)
    render(<MemoryRouter initialEntries={['/admin/members']}><AdminNav/></MemoryRouter>)
    expect(screen.queryByRole('button',{name:'관리자 메뉴 열기'})).not.toBeInTheDocument()
    const nav=screen.getByRole('navigation',{name:'관리자 메뉴'})
    expect(within(nav).getAllByRole('link')).toHaveLength(5)
    expect(within(nav).getByRole('link',{name:'회원 관리'})).toHaveAttribute('aria-current','page')
  })
  it('모바일 회원 목록에서 상세 하단 패널을 열고 닫아도 제재 조작은 실행하지 않는다',async()=>{
    mobile()
    const {fetchMock}=setup('/admin/members')
    const select=await screen.findByRole('button',{name:/game_member02/})
    await userEvent.click(select)
    const detail=screen.getByRole('dialog',{name:'회원 상세'})
    expect(within(detail).getByText(/참여 중인 파티/)).toHaveTextContent('2개')
    expect(within(detail).getByRole('button',{name:'제재 해제'})).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('dialog',{name:'회원 상세'})).not.toBeInTheDocument()
    expect(select).toHaveFocus()
    expect(fetchMock.mock.calls.filter(([url,init])=>String(url).includes('/service/admin/restrictions/')&&init?.method==='POST')).toHaveLength(0)
  })
  it('모바일 이의제기는 상세 패널에서 기존 결정·확인 폼을 유지한다',async()=>{
    mobile()
    setup('/admin/appeals')
    await userEvent.click(await screen.findByRole('button',{name:/#139 game_member02/}))
    const detail=screen.getByRole('dialog',{name:'이의제기 상세'})
    expect(within(detail).getByRole('combobox',{name:'결정'})).toHaveValue('MAINTAIN')
    await userEvent.type(within(detail).getByRole('textbox',{name:'검토 결과 및 안내'}),'검토 후 기존 조치가 유지됩니다.')
    await userEvent.click(within(detail).getByRole('button',{name:'처리 확인'}))
    expect(within(detail).getByRole('button',{name:'결과 확정'})).toBeEnabled()
    await userEvent.click(within(detail).getByRole('button',{name:'닫기'}))
    expect(screen.queryByRole('dialog',{name:'이의제기 상세'})).not.toBeInTheDocument()
  })
  it('기간을 바꾸면 이전 제재 확인이 무효화되고 새로 확인한 결정만 제출한다',async()=>{
    mobile()
    const {fetchMock}=setup('/admin/appeals')
    await userEvent.click(await screen.findByRole('button',{name:/#139 game_member02/}))
    const detail=within(screen.getByRole('dialog',{name:'이의제기 상세'}))
    await userEvent.selectOptions(detail.getByRole('combobox',{name:'결정'}),'SHORTEN')
    await userEvent.type(detail.getByRole('textbox',{name:'검토 결과 및 안내'}),'검토 후 제재 기간을 조정합니다.')
    await userEvent.click(detail.getByRole('button',{name:'처리 확인'}))
    await userEvent.selectOptions(detail.getByRole('combobox',{name:'변경 기간'}),'1')
    expect(detail.queryByRole('button',{name:'결과 확정'})).not.toBeInTheDocument()
    await userEvent.click(detail.getByRole('button',{name:'처리 확인'}))
    expect(fetchMock.mock.calls.some(([url])=>url.endsWith('/decision'))).toBe(false)
    await userEvent.click(detail.getByRole('button',{name:'결과 확정'}))
    const submission=fetchMock.mock.calls.find(([url])=>url.endsWith('/decision'))
    expect(JSON.parse(String(submission?.[1]?.body))).toMatchObject({action:'SHORTEN',days:1})
  })
})

it('제한 종료 시 서버를 다시 확인하고 조회 장애가 있는 동안 제한 화면을 유지한다', async () => {
  const expiry = new Date(Date.now()+1800).toISOString()
  let fail = false, remaining = true
  const fetch = vi.fn(async () => fail ? json({},503) : json({restricted:remaining,
    restriction: remaining ? {id:1,userId:1,reason:'ABUSE',details:'검증용 제한',createdAt:expiry,endsAt:expiry} : undefined,
  }))
  vi.stubGlobal('fetch',fetch)
  const client = new QueryClient({ defaultOptions:{queries:{retry:false}} })
  render(<QueryClientProvider client={client}><MemoryRouter>
    <AccountRestrictionGate><p>정상 화면</p></AccountRestrictionGate>
  </MemoryRouter></QueryClientProvider>)
  await screen.findByText('서비스 이용이 제한되었습니다.')
  fail = true
  await act(async()=>{await client.invalidateQueries({queryKey:['account','restriction']})})
  await screen.findByRole('button',{name:'다시 시도'})
  expect(screen.queryByText('정상 화면')).not.toBeInTheDocument()
  fail = false
  remaining = false
  await screen.findByText('정상 화면',undefined,{timeout:5000})
  expect(fetch.mock.calls.length).toBeGreaterThanOrEqual(3)
})
