import { useId } from 'react'
import { DateTimeFields, deadlineMaximum, deadlineMinimum, fiveMinutes, seoulDateTime } from './DateTimeFields'

export function VotingDeadline({ value, onChange, disabled, earliest, latest, custom, onCustomChange }: {
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  earliest?: number
  latest?: number
  custom: boolean
  onCustomChange: (enabled: boolean) => void
}) {
  const field = useId()
  const now = Date.now()
  const min = Math.ceil((earliest ?? deadlineMinimum(now)) / fiveMinutes) * fiveMinutes
  const max = Math.floor(Math.min(deadlineMaximum(now), latest ?? Infinity) / fiveMinutes) * fiveMinutes
  return <div className="voting-deadline">
    <label className="voting-deadline-switch">
      <span>투표 마감 설정</span>
      <input type="checkbox" role="switch" checked={custom} aria-controls={field} disabled={disabled}
        onChange={event => onCustomChange(event.target.checked)}/>
    </label>
    {value && <p className="ps-datetime-summary" aria-live="polite">마감 예정: {value.replace('T', ' ')} (한국시간)</p>}
    <div id={field} hidden={!custom}>
      {custom && (max < min ? <p className="muted small-text">설정할 수 있는 마감 시간이 없습니다.</p> :
        <DateTimeFields value={value} onChange={onChange} disabled={disabled}
          minValue={seoulDateTime(min)} maxValue={seoulDateTime(max)} summaryLabel="응답 마감"/>)}
    </div>
  </div>
}
