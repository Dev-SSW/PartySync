import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { AuthProvider, RequireMember } from '../features/member/Auth'
import { useAccount } from '../features/account/AccountAuth'
import { storeAccount } from '../features/account/accountStorage'
import { readSessions, writeSessions } from '../features/member/storage'
import { AUTH_INVALID } from '../api/client'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { PostEditor } from '../pages/Posts'

const firstToken='m_'+'A'.repeat(43), restoredToken='m_'+'B'.repeat(43)
const accountToken='u_'+'C'.repeat(43)
const user={userId:83015,loginId:'post-draft-member',createdAt:''}
const nextUser={...user,userId:83016,loginId:'another-member'}
const nextAccountToken='u_'+'D'.repeat(43)
const expiresAt='2030-01-01T00:00:00Z'
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status})
function setup(mode: 'post' | 'poll' = 'post') {
  storeAccount({user,token:accountToken,expiresAt,revision:'post-draft-account'})
  writeSessions([{groupId:1,name:'Draft Party',token:firstToken,revision:'before-401',
    accountUserId:user.userId,expiresAt}])
  let finishEnter!: (response: Response) => void
  const delayedEnter = new Promise<Response>(resolve => { finishEnter = resolve })
  const fetch=vi.fn(async(url:string,init:RequestInit={})=>{
    const p=new URL(url,'https://example.test').pathname
    if(p==='/api/auth/refresh')return json({code:'UNAUTHORIZED'},401)
    const isNextAccount = (init.headers as Record<string, string>).Authorization === `Bearer ${nextAccountToken}`
    if(p==='/api/account/me')return json(isNextAccount ? nextUser : user)
    if(p==='/api/account/groups/1/session')return isNextAccount ? json({}, 403) : delayedEnter
    if(p==='/api/members/me')return json({groupId:1,memberId:10,nickname:'Writer',role:'OWNER'})
    if(p==='/api/groups/1/categories')return json([{categoryId:1,name:'공통'}])
    if(p.endsWith('/posts') && init.method==='POST')return json({postId:100},201)
    throw new Error('Unexpected '+url)
  })
  vi.stubGlobal('fetch',fetch)
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  const router=createMemoryRouter([
    {path:'/groups/:groupId',element:<><UnsavedNavigationGuard/><RequireMember/></>,
      children:[{path:'posts/new',element:<PostEditor/>},
        {path:'posts/polls/new',element:<PostEditor poll/>}]},
  ],{initialEntries:['/groups/1/posts/' + (mode === 'poll' ? 'polls/new' : 'new')]})
  function SwitchAccount() {
    const { accept } = useAccount()
    return <button onClick={() => accept({ user: nextUser, accountAccessToken: nextAccountToken, expiresAt })}>계정 교체</button>
  }
  render(<QueryClientProvider client={client}><AuthProvider><SwitchAccount/><RouterProvider router={router}/></AuthProvider></QueryClientProvider>)
  return {router,fetch,completeRecovery:()=>finishEnter(json({
    group:{groupId:1,name:'Draft Party',description:'',createdAt:'',memberCount:1},
    member:{groupId:1,memberId:10,nickname:'Writer',role:'OWNER'},
    memberAccessToken:restoredToken,expiresAt,
  }))}
}
it('계정 전환 뒤 이전 계정의 파티 복구 응답을 저장하지 않는다', async () => {
  const { fetch, completeRecovery } = setup()
  await screen.findByLabelText('제목')
  await act(async () => {
    window.dispatchEvent(new CustomEvent(AUTH_INVALID, { detail: { groupId: 1, token: firstToken } }))
  })
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith('/account/groups/1/session'))).toHaveLength(1))
  await userEvent.click(screen.getByRole('button', { name: '계정 교체' }))
  await waitFor(() => expect(fetch.mock.calls.filter(([url]) => url.endsWith('/account/groups/1/session'))).toHaveLength(2))
  await act(async () => { completeRecovery() })
  expect(readSessions()).toEqual([])
  expect(screen.queryByLabelText('제목')).not.toBeInTheDocument()
})
it('실제 AuthProvider에서 401로 파티 토큰이 회수되고 재발급되어도 작성 중인 게시글을 복원한다',async()=>{
  const {router,fetch,completeRecovery}=setup()
  const title=await screen.findByLabelText('제목')
  await userEvent.type(title,'복원해야 할 게시글 제목')
  await userEvent.type(screen.getByLabelText('본문'),'세션 교체 후에도 남을 본문')
  await act(async()=>{
    window.dispatchEvent(new CustomEvent(AUTH_INVALID,{detail:{groupId:1,token:firstToken}}))
  })
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/account/groups/1/session'))).toBe(true))
  await waitFor(()=>expect(screen.queryByLabelText('제목')).not.toBeInTheDocument())
  await act(async()=>{completeRecovery()})
  expect(await screen.findByLabelText('제목')).toHaveValue('복원해야 할 게시글 제목')
  expect(screen.getByLabelText('본문')).toHaveValue('세션 교체 후에도 남을 본문')
  expect(router.state.location.pathname).toBe('/groups/1/posts/new')
  expect(await screen.findByRole('status')).toHaveTextContent('초안을 되살렸습니다')
})

it('계정 연결 파티 토큰이 401로 교체되어도 게시판 투표의 선택지·익명/복수 방식·마감 일시를 보존한다',async()=>{
  const {fetch,completeRecovery}=setup('poll')
  await screen.findByLabelText('제목')
  fireEvent.change(screen.getByLabelText('제목'),{target:{value:'복원할 투표'}})
  fireEvent.change(screen.getByLabelText('본문'),{target:{value:'투표 설명을 보존'}})
  fireEvent.change(screen.getByRole('textbox',{name:'선택지 1'}),{target:{value:'첫 번째'}})
  fireEvent.change(screen.getByRole('textbox',{name:'선택지 2'}),{target:{value:'두 번째'}})
  await userEvent.click(screen.getByRole('radio',{name:/익명 투표/}))
  await userEvent.click(screen.getByRole('radio',{name:/복수 선택/}))
  await userEvent.click(screen.getByRole('switch',{name:/투표 마감/}))
  await userEvent.selectOptions(screen.getByLabelText('분'),'35')
  const deadline = screen.getByText(/마감 예정:/).textContent
  await act(async()=>{window.dispatchEvent(new CustomEvent(AUTH_INVALID,{detail:{groupId:1,token:firstToken}}))})
  await waitFor(()=>expect(fetch.mock.calls.some(([url])=>url.endsWith('/account/groups/1/session'))).toBe(true))
  await waitFor(()=>expect(screen.queryByLabelText('제목')).not.toBeInTheDocument())
  await act(async()=>{completeRecovery()})
  expect(await screen.findByLabelText('제목')).toHaveValue('복원할 투표')
  expect(screen.getByLabelText('본문')).toHaveValue('투표 설명을 보존')
  expect(screen.getByRole('textbox',{name:'선택지 1'})).toHaveValue('첫 번째')
  expect(screen.getByRole('textbox',{name:'선택지 2'})).toHaveValue('두 번째')
  expect(screen.getByRole('radio',{name:/익명 투표/})).toBeChecked()
  expect(screen.getByRole('radio',{name:/복수 선택/})).toBeChecked()
  expect(screen.getByText(/마감 예정:/)).toHaveTextContent(deadline!)
  expect(screen.getByRole('switch',{name:/투표 마감/})).toBeChecked()
  expect(screen.getByLabelText('분')).toHaveValue('35')
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  await userEvent.click(screen.getByRole('link',{name:'목록으로'}))
  await waitFor(()=>expect(confirm).toHaveBeenCalled())
  expect(screen.getByLabelText('제목')).toHaveValue('복원할 투표')
})
