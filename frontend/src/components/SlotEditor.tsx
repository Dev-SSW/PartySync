import { useRef } from 'react'
import { useSlotDrag } from '../hooks/useSlotDrag'
import { TimeGrid } from './TimeGrid'
import { CALENDAR_DAY_LABELS, SUNDAY_FIRST_INDICES, calendarWeekdayClass, hourState, setHour, time } from '../utils/schedule'

export function SlotEditor({
  cells,
  onChange,
  label,
  disabled = false,
}: {
  cells: boolean[]
  onChange: (cells: boolean[]) => void
  label: string
  disabled?: boolean
}) {
  return (
    <SelectionGrid
      days={[cells]}
      labels={[label]}
      onChange={(next) => onChange(next[0])}
      disabled={disabled}
    />
  )
}
export function WeeklySlotEditor({
  cells,
  onChange,
  disabled = false,
  headings,
}: {
  cells: boolean[][]
  onChange: (cells: boolean[][]) => void
  disabled?: boolean
  headings?: string[]
}) {
  // Repeating schedules retain canonical Monday-first arrays. Dated schedules
  // already follow their chronological Sunday-first date range.
  const displayed = headings ? cells : SUNDAY_FIRST_INDICES.map(index => cells[index])
  function change(next: boolean[][]) {
    if (headings) onChange(next)
    else onChange(cells.map((_, index) => next[SUNDAY_FIRST_INDICES.indexOf(index as typeof SUNDAY_FIRST_INDICES[number])]))
  }
  return (
    <SelectionGrid
      days={displayed}
      labels={CALENDAR_DAY_LABELS.map(day => `${day}요일`)}
      onChange={change}
      disabled={disabled}
      fullDay
      headings={headings}
    />
  )
}
function SelectionGrid({
  days,
  labels,
  onChange,
  disabled,
  fullDay = false,
  headings,
}: {
  days: boolean[][]
  labels: string[]
  onChange: (days: boolean[][]) => void
  disabled: boolean
  fullDay?: boolean
  headings?: string[]
}) {
  const latest = useRef(days)
  latest.current = days
  const bind = useSlotDrag({
    enabled: !disabled,
    get: (col, row) => hourState(latest.current[col], row) === 'full',
    set: (col, row, value) => {
      const next = latest.current.map((day, i) => (i === col ? setHour(day, row, value) : day))
      latest.current = next
      onChange(next)
    },
  })
  return (
    <TimeGrid
      fullDay={fullDay}
      compactMobile={fullDay}
      selectedHours={fullDay ? days.reduce((sum, day) =>
        sum + Array.from({ length: 24 }, (_, hour) => hourState(day, hour) === 'full').filter(Boolean).length, 0) : 0}
      label="가능 시간 선택"
      hiddenNote={(col) => (days[col].slice(4, 16).some(Boolean) ? '선택 있음' : undefined)}
      columns={labels.map((label, index) => ({ id: label, label, header: fullDay ? <span className={calendarWeekdayClass(CALENDAR_DAY_LABELS[index])}>{headings?.[index] ?? CALENDAR_DAY_LABELS[index]}</span> : undefined }))}
      renderCell={(col, row) => (
        <button
          type="button"
          role="checkbox"
          aria-checked={
            hourState(days[col], row) === 'partial' ? 'mixed' : hourState(days[col], row) === 'full'
          }
          disabled={disabled}
          aria-label={`${labels[col]} ${time(row * 60)}~${time((row + 1) * 60)}`}
          className={`calendar-cell selection-cell ${hourState(days[col], row) === 'full' ? 'selected' : hourState(days[col], row) === 'partial' ? 'partial' : ''}`}
          {...bind(col, row)}
        >
          <span className="my-check" aria-hidden="true">
            {hourState(days[col], row) === 'full'
              ? '✓'
              : hourState(days[col], row) === 'partial'
                ? '◐'
                : ''}
          </span>
          <span>
            {hourState(days[col], row) === 'full'
              ? '가능'
              : hourState(days[col], row) === 'partial'
                ? '부분 가능'
                : '선택'}
          </span>
        </button>
      )}
    />
  )
}
