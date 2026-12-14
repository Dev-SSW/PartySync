import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DateTimeFields } from './DateTimeFields'

describe('DateTimeFields', () => {
  it('requires choosing a date before editing time and then defaults to 19:00', () => {
    const onChange = vi.fn()
    render(<DateTimeFields value="" minDate="2030-01-01" onChange={onChange} />)

    expect((screen.getByLabelText('시간') as HTMLInputElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: '2030-01-02' } })
    expect(onChange).toHaveBeenCalledWith('2030-01-02T19:00')
  })

  it('keeps an explicitly chosen time when the date changes', () => {
    const onChange = vi.fn()
    render(<DateTimeFields value="2030-01-02T20:30" onChange={onChange} />)

    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: '2030-01-03' } })
    expect(onChange).toHaveBeenCalledWith('2030-01-03T20:30')
  })

  it('uses the fixed calendar date when choosing a quick meeting time', () => {
    const onChange = vi.fn()
    render(<DateTimeFields value="" fixedDate="2030-01-02"
      onChange={onChange} quickTimes={['18:00', '20:00']} />)

    expect(screen.queryByLabelText('날짜')).toBeNull()
    expect((screen.getByLabelText('시간') as HTMLInputElement).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: '20:00' }))
    expect(onChange).toHaveBeenCalledWith('2030-01-02T20:00')
  })

  it('respects disabled state for the date, time and quick options', () => {
    render(<DateTimeFields value="2030-01-02T18:00" disabled onChange={vi.fn()} />)
    expect((screen.getByLabelText('날짜') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByLabelText('시간') as HTMLInputElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: '18:00' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
