import { useState } from 'react'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { TargetReportDialog } from '../features/support/TargetReportDialog'
import { UnsavedNavigationGuard, useUnsaved } from '../hooks/useUnsaved'

const session={groupId:1,token:'G'.repeat(43),revision:'report-navigation',name:'테스트 파티'}
vi.mock('../features/member/Auth',()=>({
  useGroupSession:()=>({session,key:['group',1,'report-navigation']}),
}))

function PostDraftAndReport() {
  const [text,setText]=useState('')
  const [open,setOpen]=useState(false)
  useUnsaved(Boolean(text),'작성 중인 게시글이 저장되지 않았습니다. 이동할까요?')
  return <section>
    <label>게시글 내용<textarea value={text} onChange={event=>setText(event.target.value)}/></label>
    <button onClick={()=>setOpen(true)}>신고 모달 열기</button>
    {open&&<TargetReportDialog targetType="POST" targetId={10} onClose={()=>setOpen(false)}/>}
  </section>
}
function setup() {
  const router=createMemoryRouter([{
    element:<><UnsavedNavigationGuard/><Outlet/></>,
    children:[
      {path:'/draft',element:<PostDraftAndReport/>},
      {path:'/next',element:<p>이동한 화면</p>},
    ],
  }],{initialEntries:['/draft']})
  const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})
  render(<QueryClientProvider client={client}><RouterProvider router={router}/></QueryClientProvider>)
  return router
}
it('부모 게시글 초안과 비어 있는 대상 신고 모달을 동시에 열면 부모 작성 내용이 탐색을 차단한다',async()=>{
  const user=userEvent.setup()
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const router=setup()
  await user.type(screen.getByRole('textbox',{name:'게시글 내용'}),'작성 중인 게시글')
  await user.click(screen.getByRole('button',{name:'신고 모달 열기'}))
  const dialog=screen.getByRole('dialog',{name:'게시글 신고'})
  await act(async()=>{await router.navigate('/next')})
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('게시글'))
  expect(router.state.location.pathname).toBe('/draft')
  expect(screen.getByRole('textbox',{name:'게시글 내용'})).toHaveValue('작성 중인 게시글')
  expect(dialog).toBeInTheDocument()
})
it('게시글과 신고 내용을 모두 작성 중이면 한 번에 두 초안을 보호하며 취소·승인을 정상 처리한다',async()=>{
  const user=userEvent.setup()
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const router=setup()
  await user.type(screen.getByRole('textbox',{name:'게시글 내용'}),'게시글 원고')
  await user.click(screen.getByRole('button',{name:'신고 모달 열기'}))
  const dialog=screen.getByRole('dialog',{name:'게시글 신고'})
  await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'신고 제목')
  await user.type(within(dialog).getByRole('textbox',{name:'신고 사유 및 설명'}),'신고 사유')
  await act(async()=>{await router.navigate('/next')})
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('여러 화면'))
  expect(router.state.location.pathname).toBe('/draft')
  expect(screen.getByRole('textbox',{name:'게시글 내용'})).toHaveValue('게시글 원고')
  expect(within(dialog).getByRole('textbox',{name:'신고 제목'})).toHaveValue('신고 제목')
  confirm.mockReturnValue(true)
  await act(async()=>{await router.navigate('/next')})
  expect(router.state.location.pathname).toBe('/next')
  expect(screen.getByText('이동한 화면')).toBeInTheDocument()
})
it('대상 신고 모달을 닫아도 부모 게시글의 이탈 보호는 유지된다',async()=>{
  const user=userEvent.setup()
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const router=setup()
  await user.type(screen.getByRole('textbox',{name:'게시글 내용'}),'수정 중인 게시글')
  await user.click(screen.getByRole('button',{name:'신고 모달 열기'}))
  const dialog=screen.getByRole('dialog',{name:'게시글 신고'})
  await user.type(within(dialog).getByRole('textbox',{name:'신고 제목'}),'임시 신고 제목')
  await user.click(within(dialog).getByRole('button',{name:'취소'}))
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('대상 신고 내용'))
  expect(dialog).toBeInTheDocument()
  confirm.mockReturnValue(true)
  await user.click(within(dialog).getByRole('button',{name:'취소'}))
  expect(screen.queryByRole('dialog',{name:'게시글 신고'})).not.toBeInTheDocument()
  confirm.mockClear()
  confirm.mockReturnValue(false)
  await act(async()=>{await router.navigate('/next')})
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('게시글'))
  expect(router.state.location.pathname).toBe('/draft')
})
