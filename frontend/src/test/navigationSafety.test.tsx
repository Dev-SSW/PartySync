import { act, render, screen, waitFor } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { RecoveryIssued } from '../pages/Recovery'

it('복구 코드 최초 발급: 같은 경로의 민감 state 제거는 허용하고, 미확인 이탈은 막는다',async()=>{
  const codes=Array.from({length:8},(_,i)=>String(i+1).repeat(4)+'-ABCD-1234-5678-90EF-ABCD-1234-5678')
  const router=createMemoryRouter([
    {path:'/account/recovery/issued',element:<><UnsavedNavigationGuard/><RecoveryIssued/></>},
    {path:'/safe',element:<div>복귀한 화면</div>}
  ],{initialEntries:[{pathname:'/account/recovery/issued',state:{codes,returnTo:'/safe',initial:true}}]})
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  render(<RouterProvider router={router}/>)
  expect(await screen.findByText('01')).toBeInTheDocument()
  await waitFor(()=>expect(router.state.location.state).toBeNull())
  await act(async()=>{await router.navigate('/safe')})
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('원본을 다시 확인할 수 없습니다'))
  expect(router.state.location.pathname).toBe('/account/recovery/issued')
  confirm.mockReturnValue(true)
  await act(async()=>{await router.navigate('/safe')})
  await waitFor(()=>expect(router.state.location.pathname).toBe('/safe'))
  expect(screen.getByText('복귀한 화면')).toBeInTheDocument()
})

it('복구 코드 보관 확인 후에는 안내 없이 지정한 화면으로 이동한다',async()=>{
  const codes=Array.from({length:8},()=> 'ABCD-EFGH-1234-5678-90AB-CDEF-1234-5678')
  const router=createMemoryRouter([
    {path:'/account/recovery/issued',element:<><UnsavedNavigationGuard/><RecoveryIssued/></>},
    {path:'/account',element:<div>내 계정</div>}
  ],{initialEntries:[{pathname:'/account/recovery/issued',state:{codes,returnTo:'/account',initial:true}}]})
  const confirm=vi.spyOn(window,'confirm')
  render(<RouterProvider router={router}/>)
  await waitFor(()=>expect(router.state.location.state).toBeNull())
  const box=screen.getByRole('checkbox',{name:'복구 코드를 안전한 곳에 저장했습니다.'})
  await act(async()=>{box.click()})
  await act(async()=>{screen.getByRole('button',{name:'저장 확인 후 계속'}).click()})
  await waitFor(()=>expect(router.state.location.pathname).toBe('/account'))
  expect(confirm).not.toHaveBeenCalled()
})
