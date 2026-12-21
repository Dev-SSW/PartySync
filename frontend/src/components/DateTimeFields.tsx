import { useRef, useState } from 'react'
import { monthDates, monthStart, moveMonth } from '../utils/month'
import { CALENDAR_DAY_LABELS } from '../utils/schedule'
import './dateTimeFields.css'

const pad = (value: number) => String(value).padStart(2, '0')
export function seoulDateTime(timestamp: number) {
  return new Date(timestamp + 9 * 3_600_000).toISOString().slice(0, 16)
}
export function todayInSeoul(offsetDays = 0): string {
  return seoulDateTime(Date.now() + offsetDays * 86_400_000).slice(0, 10)
}
export const deadlineMinimum = (now: number) => now + 3 * 3_600_000
export const deadlineMaximum = (now: number) => now + 7 * 86_400_000
export const fiveMinutes = 5 * 60_000

type DateField = {
  value: string
  onChange: (date: string) => void
  minDate?: string
  maxDate?: string
  disabled?: boolean
  label?: string
  initiallyOpen?: boolean
  keepOpen?: boolean
}

export function CalendarDaysPicker({ selected, onSelect, minDate, maxDate, disabled,
  atLimit = false, label = '날짜 달력' }: {
  selected: readonly string[]
  onSelect: (date: string) => void
  minDate?: string
  maxDate?: string
  disabled?: boolean
  atLimit?: boolean
  label?: string
}) {
  const preferred = selected[0] || minDate || todayInSeoul()
  const initialDate = minDate && preferred < minDate ? minDate : maxDate && preferred > maxDate ? maxDate : preferred
  const [month, setMonth] = useState(() => monthStart(initialDate))
  return <div className="ps-datetime-calendar" role="group" aria-label={label}>
    <div className="ps-datetime-calendar-nav">
      <button type="button" className="button small" aria-label="이전 달"
        disabled={disabled || (!!minDate && month <= monthStart(minDate))}
        onClick={() => setMonth(current => moveMonth(current, -1))}>‹</button>
      <strong aria-live="polite">{Number(month.slice(0, 4))}년 {Number(month.slice(5, 7))}월</strong>
      <button type="button" className="button small" aria-label="다음 달"
        disabled={disabled || (!!maxDate && month >= monthStart(maxDate))}
        onClick={() => setMonth(current => moveMonth(current, 1))}>›</button>
    </div>
    <div className="ps-datetime-calendar-grid">
      {CALENDAR_DAY_LABELS.map(day => <span key={day}>{day}</span>)}
      {monthDates(month).map(day => {
        if (day.slice(0, 7) !== month.slice(0, 7)) return <span key={day}/>
        const picked = selected.includes(day)
        return <button key={day} type="button" aria-label={day} aria-pressed={picked}
          disabled={disabled || (atLimit && !picked) || (!!minDate && day < minDate) || (!!maxDate && day > maxDate)}
          onClick={() => onSelect(day)}>{Number(day.slice(8))}</button>
      })}
    </div>
  </div>
}

export function CalendarDateField({ value, onChange, minDate, maxDate, disabled,
  label = '날짜', initiallyOpen = false, keepOpen = false }: DateField) {
  const [expanded, setExpanded] = useState(initiallyOpen)
  const summary = useRef<HTMLElement>(null)
  return <details className="ps-date-picker" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary ref={summary} aria-label={label + ' 선택'}>{label} <strong>{value || '선택'}</strong></summary>
    {expanded && <CalendarDaysPicker selected={value ? [value] : []} minDate={minDate} maxDate={maxDate}
      disabled={disabled} label={label + ' 달력'} onSelect={date => {
        onChange(date)
        if (!keepOpen) { setExpanded(false); summary.current?.focus() }
      }}/>}
  </details>
}

type DateTimeFieldsProps = DateField & {
  fixedDate?: string
  minValue?: string
  maxValue?: string
  summaryLabel?: string
}

const times = Array.from({length:288}, (_, index) => pad(Math.floor(index / 12)) + ':' + pad(index % 12 * 5))

export function DateTimeFields({ value, onChange, minDate, maxDate, disabled, fixedDate,
  minValue, maxValue, initiallyOpen, keepOpen, summaryLabel = '선택한 일시' }: DateTimeFieldsProps) {
  const date = fixedDate ?? value.slice(0, 10)
  const allowed = (day: string) => times.filter(time => {
    const stamp = day + 'T' + time
    return (!minValue || stamp >= minValue) && (!maxValue || stamp <= maxValue)
  })
  const choices = date ? allowed(date) : []
  const time = value.slice(11, 16) || (choices.includes('19:00') ? '19:00' : choices[0]) || ''
  const hour = Number(time.slice(0, 2))
  const period = hour < 12 ? 'AM' : 'PM'
  const minute = time.slice(3, 5)
  function changeDate(next: string) {
    const nextChoices = allowed(next)
    const preferred = time || '19:00'
    const nextTime = nextChoices.includes(preferred) ? preferred : nextChoices.find(option => option >= preferred) ?? nextChoices.at(-1)
    if (nextTime) onChange(next + 'T' + nextTime)
  }
  function changeHour(next: string) {
    const match = choices.find(option => option === next + ':' + minute) ?? choices.find(option => option.startsWith(next + ':'))
    if (match) onChange(date + 'T' + match)
  }
  const selectableHours = [...new Set(choices.map(option => option.slice(0, 2)))]
  const shownHours = selectableHours.filter(value => (Number(value) < 12 ? 'AM' : 'PM') === period)
  const shownMinutes = choices.filter(option => option.startsWith(pad(hour) + ':')).map(option => option.slice(3))
  return <div className="ps-datetime-fields">
    {fixedDate ? <div className="ps-datetime-locked">날짜 <strong>{fixedDate}</strong></div> :
      <CalendarDateField value={date} onChange={changeDate} minDate={minDate ?? minValue?.slice(0, 10)}
        maxDate={maxDate ?? maxValue?.slice(0, 10)} disabled={disabled} initiallyOpen={initiallyOpen} keepOpen={keepOpen} />}
    <div className="ps-datetime-clock" role="group" aria-label="시간 선택">
      <label>오전/오후<select aria-label="오전/오후" value={period} disabled={disabled || !choices.length}
        onChange={event => {
          const next = pad(hour % 12 + (event.target.value === 'AM' ? 0 : 12))
          const fallback = selectableHours.find(value => (Number(value) < 12 ? 'AM' : 'PM') === event.target.value)
          if (selectableHours.includes(next)) changeHour(next)
          else if (fallback) changeHour(fallback)
        }}>
        <option value="AM" disabled={!selectableHours.some(value => Number(value) < 12)}>오전</option>
        <option value="PM" disabled={!selectableHours.some(value => Number(value) >= 12)}>오후</option>
      </select></label>
      <label>시<select aria-label="시" disabled={disabled || !choices.length} value={pad(hour)}
        onChange={event => changeHour(event.target.value)}>
        {time && !shownHours.includes(pad(hour)) && <option value={pad(hour)}>{hour % 12 || 12}</option>}
        {!time && <option value="00">시 선택</option>}
        {shownHours.map(value => <option key={value} value={value}>{Number(value) % 12 || 12}</option>)}
      </select></label>
      <label>분<select aria-label="분" disabled={disabled || !choices.length} value={minute}
        onChange={event => onChange(date + 'T' + pad(hour) + ':' + event.target.value)}>
        {!shownMinutes.includes(minute) && <option value={minute}>{minute || '분 선택'}</option>}
        {shownMinutes.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
    </div>
    <p className="ps-datetime-summary" aria-live="polite">{value
      ? summaryLabel + ': ' + value.replace('T', ' ') + ' (한국시간)'
      : '날짜를 먼저 선택해 주세요.'}</p>
  </div>
}
