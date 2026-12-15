import { act, render, screen, waitFor } from '@testing-library/react'
import { createBrowserRouter, createMemoryRouter, Outlet, RouterProvider } from 'react-router-dom'
import { UnsavedNavigationGuard } from '../hooks/useUnsaved'
import { RecoveryIssued } from '../pages/Recovery'
import { prepareAndroidPartyHistory } from '../features/pwa/navigation'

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

it('설치형 Android에서도 일회성 복구 코드 state를 확인창 없이 제거하고 이탈은 보호한다',async()=>{
  const before=window.location.pathname+window.location.search
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome')
  vi.stubGlobal('matchMedia',()=>({matches:true}))
  const codes=Array.from({length:8},()=> 'ABCD-EFGH-1234-5678-90AB-CDEF-1234-5678')
  window.history.replaceState({idx:0,usr:{codes,returnTo:'/account',initial:true},key:'default'},'', '/account/recovery/issued')
  prepareAndroidPartyHistory()
  const router=createBrowserRouter([{element:<><UnsavedNavigationGuard/><Outlet/></>,children:[
    {path:'/',element:<div>홈</div>},{path:'/account',element:<div>내 계정</div>},
    {path:'/account/recovery/issued',element:<RecoveryIssued/>}
  ]}])
  const confirm=vi.spyOn(window,'confirm').mockReturnValue(false)
  const view=render(<RouterProvider router={router}/>)
  try{
    expect(await screen.findByText('01')).toBeInTheDocument()
    await waitFor(()=>{
      expect(window.history.state?.usr?.codes).toBeUndefined()
      expect(router.state.location.state?.codes).toBeUndefined()
      expect(window.history.state?.partySyncHierarchy?.paths).toEqual(['/','/account','/account/recovery/issued'])
    })
    expect(confirm).not.toHaveBeenCalled()
    expect(window.history.state?.partySyncHierarchy?.paths).toEqual(['/','/account','/account/recovery/issued'])
    await act(async()=>{await router.navigate('/account')})
    await waitFor(()=>expect(confirm).toHaveBeenCalledTimes(1))
    expect(router.state.location.pathname).toBe('/account/recovery/issued')
    await act(async()=>{screen.getByRole('checkbox',{name:'복구 코드를 안전한 곳에 저장했습니다.'}).click()})
    await act(async()=>{screen.getByRole('button',{name:'저장 확인 후 계속'}).click()})
    await waitFor(()=>expect(router.state.location.pathname).toBe('/account'))
    expect(window.history.state?.idx).toBe(1)
    expect(confirm).toHaveBeenCalledTimes(1)
  }finally{view.unmount();router.dispose();window.history.replaceState(null,'',before)}
})
