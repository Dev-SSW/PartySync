import { render, screen, waitFor, within } from '@testing-library/react'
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
 const fetchMock=vi.fn().mockImplementation(async(url:string)=>{
  if(url.endsWith('/auth/refresh'))return json({},401)
  if(url.endsWith('/account/me'))return json({userId:1,loginId:'registered',createdAt:'2026-11-01T00:00:00Z'})
  if(url.endsWith('/groups/2/members/me'))return json({memberId:22,groupId:2,nickname:'B 파티원',role:'MEMBER'})
  if(url.endsWith('/groups/2'))return json({groupId:2,name:'파티 B',description:'',memberCount:1,createdAt:'2026-12-01T00:00:00Z'})
  if(url.endsWith('/service/notices'))return json([])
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
 it('복수 비회원 파티의 문의 목록·상세·메뉴 이동에서 선택된 파티를 유지한다',async()=>{
  const {fetchMock,router}=setup('/support?groupId=2')
  const ticket=await screen.findByRole('link',{name:/파티 B 신고/})
  expect(screen.getByRole('link',{name:'문의 작성'})).toHaveAttribute('href','/support/new?groupId=2')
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
  await screen.findByRole('heading',{name:'문의·신고'})
  expect(router.state.location.pathname+router.state.location.search).toBe('/support?groupId=2')
  await waitFor(()=>expect(fetchMock.mock.calls.some(([url])=>String(url).endsWith('/service/tickets'))).toBe(true))
  for(const [url,init] of fetchMock.mock.calls){
   if(String(url).endsWith('/service/tickets'))expect(init.headers.Authorization).toBe('Bearer '+memberB)
  }
 })
})
