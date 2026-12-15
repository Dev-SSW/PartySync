import { useState } from 'react'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from '../components/Modal'
import { AdaptivePanel } from '../components/AdaptivePanel'
import { ConfirmationDialog } from '../components/ConfirmationDialog'

class FakeCloseWatcher extends EventTarget{
  static active=new Set<FakeCloseWatcher>()
  constructor(){super();FakeCloseWatcher.active.add(this)}
  destroy(){FakeCloseWatcher.active.delete(this)}
  request(){
    this.destroy()
    this.dispatchEvent(new Event('close'))
  }
}
function setupDevice(){
  vi.spyOn(navigator,'userAgent','get').mockReturnValue('Android Chrome')
  vi.stubGlobal('CloseWatcher',FakeCloseWatcher)
}
async function back(){
  expect(FakeCloseWatcher.active.size).toBe(1)
  await act(async()=>{[...FakeCloseWatcher.active][0].request()})
}
function Nested(){
  const [open,setOpen]=useState(true),[inner,setInner]=useState(false),[busy,setBusy]=useState(true)
  return <>
    {open&&<AdaptivePanel title="상위 패널" anchor={null} onClose={()=>setOpen(false)}>
      <button onClick={()=>setInner(true)}>확인창 열기</button>
      {inner&&<ConfirmationDialog title="하위 확인창" busy={busy} onClose={()=>setInner(false)}>
        <button onClick={()=>setBusy(false)}>완료</button>
      </ConfirmationDialog>}
    </AdaptivePanel>}
    <p>기존 화면</p>
  </>
}
it('중첩 패널에서 한 번의 시스템 닫기 요청은 최상위 모달만 닫고 처리 중이면 유지한다',async()=>{
  setupDevice()
  const view=render(<Nested/>)
  try{
    await userEvent.click(screen.getByRole('button',{name:'확인창 열기'}))
    await back()
    expect(screen.getByRole('dialog',{name:'하위 확인창'})).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button',{name:'완료'}))
    await back()
    expect(screen.queryByRole('dialog',{name:'하위 확인창'})).not.toBeInTheDocument()
    expect(screen.getByRole('dialog',{name:'상위 패널'})).toBeInTheDocument()
    await back()
    expect(screen.queryByRole('dialog',{name:'상위 패널'})).not.toBeInTheDocument()
    expect(screen.getByText('기존 화면')).toBeInTheDocument()
    await waitFor(()=>expect(FakeCloseWatcher.active.size).toBe(0))
  }finally{view.unmount()}
})
it('URL 기반 모달은 별도의 watcher를 만들지 않고 내부 로컬 모달만 처리한다',async()=>{
  setupDevice()
  function Example(){
    const [open,setOpen]=useState(false)
    return <Modal title="URL 모달" historyManaged onClose={()=>{}}>
      <button onClick={()=>setOpen(true)}>내부 열기</button>
      {open&&<Modal title="내부 모달" onClose={()=>setOpen(false)}>내용</Modal>}
    </Modal>
  }
  const view=render(<Example/>)
  try{
    expect(FakeCloseWatcher.active.size).toBe(0)
    await userEvent.click(screen.getByRole('button',{name:'내부 열기'}))
    await back()
    expect(screen.queryByRole('dialog',{name:'내부 모달'})).not.toBeInTheDocument()
    expect(within(screen.getByRole('dialog',{name:'URL 모달'})).getByRole('button',{name:'내부 열기'})).toBeInTheDocument()
    await waitFor(()=>expect(FakeCloseWatcher.active.size).toBe(0))
  }finally{view.unmount()}
})
