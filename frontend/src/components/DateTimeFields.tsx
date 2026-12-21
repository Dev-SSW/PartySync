import { useId, useState, type ReactNode } from 'react'
import { monthDates, monthStart, moveMonth } from '../utils/month'
import { CALENDAR_DAY_LABELS } from '../utils/schedule'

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
  inlinePickers?: boolean
}

export function DateTimeFields({
  value, onChange, disabled = false, fixedDate, minDate, maxDate,
  quickTimes = ['18:00', '19:00', '20:00', '21:00'],
  defaultTime = '19:00', summaryLabel = '선택한 일시', additionalField, inlinePickers = false,
}: DateTimeFieldsProps) {
  const dateId = useId()
  const timeId = useId()
  const date = fixedDate ?? value.slice(0, 10)
  const time = value.slice(11, 16)
  const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
  const canEditTime = hasDate && !disabled
  const [calendarMonth, setCalendarMonth] = useState(() => monthStart(fixedDate || value || minDate || todayInSeoul()))
  const selectableMonth = monthStart(date || minDate || todayInSeoul())
  const hours = time.slice(0, 2) || defaultTime.slice(0, 2)
  const minutes = time.slice(3, 5) || defaultTime.slice(3, 5)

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
    {inlinePickers && <div className="ps-datetime-pickers">
      {!fixedDate && <details onToggle={event => { if (event.currentTarget.open) setCalendarMonth(selectableMonth) }}>
        <summary>달력에서 날짜 선택</summary>
        <div className="ps-datetime-calendar">
          <div className="ps-datetime-calendar-nav">
            <button type="button" className="button small" aria-label="이전 달"
              disabled={disabled || (!!minDate && calendarMonth <= monthStart(minDate))}
              onClick={() => setCalendarMonth(month => moveMonth(month, -1))}>‹</button>
            <strong aria-live="polite">{Number(calendarMonth.slice(0, 4))}년 {Number(calendarMonth.slice(5, 7))}월</strong>
            <button type="button" className="button small" aria-label="다음 달"
              disabled={disabled || (!!maxDate && calendarMonth >= monthStart(maxDate))}
              onClick={() => setCalendarMonth(month => moveMonth(month, 1))}>›</button>
          </div>
          <div className="ps-datetime-calendar-grid">
            {CALENDAR_DAY_LABELS.map(day => <span key={day}>{day}</span>)}
            {monthDates(calendarMonth).map(day => day.slice(0, 7) !== calendarMonth.slice(0, 7) ? <span key={day}/> :
              <button key={day} type="button" aria-label={day} aria-pressed={date === day}
                disabled={disabled || (!!minDate && day < minDate) || (!!maxDate && day > maxDate)}
                onClick={event => {
                  const picker = event.currentTarget.closest('details')
                  changeDate(day)
                  if (picker) {
                    picker.open = false
                    picker.querySelector('summary')?.focus()
                  }
                }}>
                {Number(day.slice(8))}
              </button>)}
          </div>
        </div>
      </details>}
      <details>
        <summary>시·분 직접 선택</summary>
        <div className="ps-datetime-clock">
          <label>시<select disabled={!canEditTime} value={hours} onChange={event => changeTime(event.target.value + ':' + minutes)}>
            {Array.from({length:24}, (_, hour) => String(hour).padStart(2, '0')).map(hour => <option key={hour}>{hour}</option>)}
          </select></label>
          <label>분<select disabled={!canEditTime} value={minutes} onChange={event => changeTime(hours + ':' + event.target.value)}>
            {Array.from({length:60}, (_, minute) => String(minute).padStart(2, '0')).map(minute => <option key={minute}>{minute}</option>)}
          </select></label>
        </div>
      </details>
    </div>}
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
