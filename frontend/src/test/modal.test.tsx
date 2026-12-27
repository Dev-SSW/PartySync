import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Modal } from '../components/Modal'
import { Feedback } from '../components/Feedback'

it('비활성·숨김·inert 입력을 건너뛰고 양방향 포커스를 순환하며 닫을 때 복귀한다', async () => {
  vi.spyOn(HTMLElement.prototype,'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
  const view = (show: boolean) => <><button>열기</button>{show && <Modal title="포커스" onClose={() => rerender(view(false))}>
    <button>마지막 활성 버튼</button>
    <input disabled aria-label="비활성 입력" />
    <select hidden aria-label="숨긴 선택" />
    <div inert><textarea aria-label="비활성 영역" /></div>
    <button tabIndex={-1}>탭에서 제외</button>
  </Modal>}</>
  const { rerender } = render(view(false))
  const trigger = screen.getByRole('button', {name:'열기'})
  trigger.focus()
  rerender(view(true))
  const last = screen.getByRole('button', {name:'마지막 활성 버튼'})
  const first = screen.getByRole('button', {name:'닫기'})
  last.focus()
  await userEvent.tab()
  expect(first).toHaveFocus()
  await userEvent.tab({ shift:true })
  expect(last).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
})

it('폼 안에서 알림 재시도나 모달 닫기를 눌러도 폼을 제출하지 않는다', async () => {
  const submit = vi.fn(event => event.preventDefault())
  const retry = vi.fn(), close = vi.fn()
  render(<form onSubmit={submit}><Modal title="편집" onClose={close}>
    <Feedback error={new Error('temporary')} retry={retry}/>
  </Modal></form>)
  await userEvent.click(screen.getByRole('button',{name:'다시 시도'}))
  await userEvent.click(screen.getByRole('button',{name:'닫기'}))
  expect(retry).toHaveBeenCalledOnce()
  expect(close).toHaveBeenCalledOnce()
  expect(submit).not.toHaveBeenCalled()
})

it('먼저 연 모달을 닫아도 나중 모달이 열려 있는 동안에는 배경 스크롤을 잠근다', () => {
  const oldOverflow = document.body.style.overflow
  document.body.style.overflow = 'auto'
  const view = (first: boolean, second: boolean) => <>
    {first && <Modal key="first" title="첫 번째" onClose={()=>{}}>첫 번째 본문</Modal>}
    {second && <Modal key="second" title="두 번째" onClose={()=>{}}>두 번째 본문</Modal>}
  </>
  const {rerender} = render(view(true,true))
  try {
    const second = screen.getByRole('dialog',{name:'두 번째'})
    expect(second).toHaveFocus()
    rerender(view(false,true))
    expect(document.body.style.overflow).toBe('hidden')
    expect(second).toHaveFocus()
    rerender(view(false,false))
    expect(document.body.style.overflow).toBe('auto')
  } finally {
    rerender(view(false,false))
    document.body.style.overflow = oldOverflow
  }
})
