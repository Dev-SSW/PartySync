import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CalendarDateField, DateTimeFields } from './DateTimeFields'

describe('투표 날짜·시간 선택기', () => {
  it('범위 밖 날짜를 비활성화하고 선택한 날짜만 돌려준다', async () => {
    const onChange = vi.fn()
    render(<CalendarDateField value="" minDate="2030-01-05" maxDate="2030-01-12" onChange={onChange}/>)
    await userEvent.click(screen.getByLabelText('날짜 선택'))
    expect((await screen.findByRole<HTMLButtonElement>('button', {name:'2030-01-04'})).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', {name:'2030-01-13'}).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', {name:'다음 달'}).disabled).toBe(true)
    await userEvent.click(screen.getByRole('button', {name:'2030-01-07'}))
    expect(onChange).toHaveBeenCalledWith('2030-01-07')
  })

  it('오전과 오후를 바꾸고 5분 단위로 시각을 선택한다', async () => {
    const onChange = vi.fn()
    render(<DateTimeFields value="2030-01-02T18:00" onChange={onChange}/>)
    await userEvent.selectOptions(screen.getByLabelText('오전/오후'), 'AM')
    expect(onChange).toHaveBeenCalledWith('2030-01-02T06:00')
    const minutes = screen.getByLabelText('분')
    expect(within(minutes).getAllByRole('option')).toHaveLength(12)
    expect(within(minutes).queryByRole('option', {name:'06'})).toBeNull()
    await userEvent.selectOptions(minutes, '05')
    expect(onChange).toHaveBeenCalledWith('2030-01-02T18:05')
  })

  it('마지막 날짜에서 최대 시간 이후를 숨긴다', () => {
    render(<DateTimeFields value="2030-01-02T18:00" maxValue="2030-01-02T18:10" onChange={vi.fn()}/>)
    expect(within(screen.getByLabelText('분')).getAllByRole('option').map(option => option.textContent))
      .toEqual(['00','05','10'])
  })

  it('캘린더에 고정된 날짜는 다시 선택할 수 없다', () => {
    render(<DateTimeFields value="2030-01-02T18:00" fixedDate="2030-01-02" onChange={vi.fn()}/>)
    expect(screen.queryByLabelText('날짜 선택')).toBeNull()
    expect(screen.getByText('2030-01-02')).toBeTruthy()
  })
})
