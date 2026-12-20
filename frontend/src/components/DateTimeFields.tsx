import { useId, type ReactNode } from 'react'

/** Keep date/time fields in Korea local time; callers remain responsible for ISO conversion. */
export function todayInSeoul(offsetDays = 0): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toLocaleDateString('sv-SE', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
  })
}

type DateTimeFieldsProps = {
  value: string
  onChange: (nextValue: string) => void
  disabled?: boolean
  fixedDate?: string
  minDate?: string
  maxDate?: string
  quickTimes?: readonly string[]
  defaultTime?: string
  summaryLabel?: string
  additionalField?: ReactNode
}

export function DateTimeFields({
  value, onChange, disabled = false, fixedDate, minDate, maxDate,
  quickTimes = ['18:00', '19:00', '20:00', '21:00'],
  defaultTime = '19:00', summaryLabel = '선택한 일시', additionalField,
}: DateTimeFieldsProps) {
  const dateId = useId()
  const timeId = useId()
  const date = fixedDate ?? value.slice(0, 10)
  const time = value.slice(11, 16)
  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
  const canEditTime = hasDate && !disabled

  function changeDate(nextDate: string) {
    onChange(nextDate ? nextDate + 'T' + (time || defaultTime) : '')
  }

  function changeTime(nextTime: string) {
    if (hasDate && /^\d{2}:\d{2}$/.test(nextTime)) onChange(date + 'T' + nextTime)
  }

  return <div className="ps-datetime-fields">
    <div className={additionalField ? 'ps-datetime-grid ps-datetime-grid-expanded' : 'ps-datetime-grid'}>
      {fixedDate ? <div className="ps-datetime-locked">
        <span>날짜</span>
        <strong>{fixedDate}</strong>
      </div> : <label htmlFor={dateId}>
        날짜
        <input id={dateId} type="date" required value={date}
          min={minDate} max={maxDate} disabled={disabled}
          onChange={event => changeDate(event.target.value)} />
      </label>}
      <label htmlFor={timeId}>
        시간
        <input id={timeId} type="time" required step={60} value={time}
          disabled={!canEditTime}
          onChange={event => changeTime(event.target.value)} />
      </label>
      {additionalField}
    </div>
    {quickTimes.length > 0 && <div className="ps-datetime-quick-times" role="group" aria-label="빠른 시간 선택">
      <span>빠른 선택</span>
      {quickTimes.map(quickTime => <button key={quickTime} type="button"
        className="button small ps-datetime-quick"
        aria-pressed={hasDate && time === quickTime}
        disabled={!canEditTime}
        onClick={() => changeTime(quickTime)}>{quickTime}</button>)}
    </div>}
    <p className="ps-datetime-summary" aria-live="polite">
      {hasDate && value.slice(11, 16)
        ? summaryLabel + ': ' + date + ' ' + value.slice(11, 16) + ' (한국시간)'
        : hasDate ? '선택 날짜: ' + date + ' · 시간을 선택해 주세요.' : '날짜를 먼저 선택해 주세요.'}
    </p>
  </div>
}
