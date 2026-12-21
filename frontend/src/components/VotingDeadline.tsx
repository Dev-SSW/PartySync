import { useId, useState } from 'react'
import { DateTimeFields, deadlineMaximum, deadlineMinimum, fiveMinutes, seoulDateTime } from './DateTimeFields'

export function VotingDeadline({ value, onChange, disabled, latest }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  latest?: number
}) {
  const [open, setOpen] = useState(false)
  const field = useId()
  const now = Date.now()
  const min = Math.ceil(deadlineMinimum(now) / fiveMinutes) * fiveMinutes
  const max = Math.floor(Math.min(deadlineMaximum(now), latest ?? Infinity) / fiveMinutes) * fiveMinutes
  return <div className="voting-deadline">
    <button type="button" className="button voting-deadline-trigger" aria-expanded={open}
      aria-controls={field} disabled={disabled} onClick={() => setOpen(!open)}>응답 마감</button>
    {value && <p className="ps-datetime-summary" aria-live="polite">마감 예정: {value.replace('T', ' ')} (한국시간)</p>}
    <div id={field} hidden={!open}>
      {open && (max < min ? <p className="muted small-text">설정할 수 있는 마감 시간이 없습니다.</p> :
        <DateTimeFields value={value} onChange={onChange} disabled={disabled}
          initiallyOpen minValue={seoulDateTime(min)} maxValue={seoulDateTime(max)} summaryLabel="응답 마감"/>)}
    </div>
  </div>
}
