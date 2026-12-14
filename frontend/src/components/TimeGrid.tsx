import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { time } from '../utils/schedule'
import { useMobile } from '../hooks/useMobile'

export interface TimeColumn {
  id: string
  label: string
  header?: ReactNode
}

/** 한 시간 행을 하나의 셀로 표시합니다. 접기는 표시만 바꿉니다. */
export function TimeGrid({
  columns,
  renderCell,
  label,
  hiddenNote,
  fullDay = false,
  compactMobile = false,
  selectedHours = 0,
}: {
  columns: TimeColumn[]
  renderCell: (column: number, slot: number) => ReactNode
  label: string
  hiddenNote?: (column: number) => string | undefined
  fullDay?: boolean
  /** Only the weekly/repeating schedule editor uses this mobile refinement. */
  compactMobile?: boolean
  selectedHours?: number
}) {
  const [expanded, setExpanded] = useState(false)
  const [zoomed, setZoomed] = useState(false)
  const scroll = useRef<HTMLDivElement>(null)
  const jumpToHour = (hour: number) => {
    const container = scroll.current
    const first = container?.querySelector<HTMLElement>('.grid-time[data-hour="0"]')
    const target = container?.querySelector<HTMLElement>(`.grid-time[data-hour="${hour}"]`)
    if (container && target && first) container.scrollTop = target.offsetTop - first.offsetTop
  }
  useLayoutEffect(() => {
    if (!fullDay || !scroll.current) return
    const row = scroll.current.querySelector<HTMLElement>('[data-hour="18"]')
    const first = scroll.current.querySelector<HTMLElement>('[data-hour="0"]')
    if (row && first) scroll.current.scrollTop = row.offsetTop - first.offsetTop
  }, [fullDay])
  const [selected, setSelected] = useState(0)
  const mobile = useMobile()
  const visible = columns
    .map((column, index) => ({ column, index }))
    .filter(({ index }) => fullDay || !mobile || index === Math.min(selected, columns.length - 1))
  const hours = Array.from({ length: 24 }, (_, hour) => hour).filter(
    (hour) => fullDay || expanded || hour < 2 || hour >= 8,
  )
  const notes = visible.flatMap(({ column, index }) => {
    const text = hiddenNote?.(index)
    return text ? [`${column.label}: ${text}`] : []
  })
  return (
    <div className={`time-grid-container ${fullDay ? 'full-day-grid' : ''} ${compactMobile && fullDay ? 'schedule-refined-grid' : ''} ${compactMobile && fullDay && mobile && zoomed ? 'is-zoomed' : ''}`.trim()}>
      {compactMobile && fullDay && mobile && <div className="schedule-refined-toolbar">
        <div className="schedule-refined-legend" aria-label="시간표 선택 범례">
          <span><i className="schedule-refined-swatch is-selected" aria-hidden="true"/>가능</span>
          <span><i className="schedule-refined-swatch" aria-hidden="true"/>미선택</span>
          <span className="schedule-refined-total">{selectedHours}시간 선택</span>
        </div>
        <div className="schedule-refined-controls">
          <button type="button" className="button small" onClick={() => jumpToHour(9)}>09시</button>
          <button type="button" className="button small" onClick={() => jumpToHour(18)}>18시</button>
          <button type="button" className="button small schedule-refined-zoom"
            aria-pressed={zoomed} onClick={() => setZoomed(value => !value)}>
            {zoomed ? '기본 보기' : '확대 편집'}
          </button>
        </div>
        {zoomed && <p className="schedule-refined-hint">칸을 넓혔습니다. 표 안에서 좌우로 이동하며 일곱 요일을 편집하세요.</p>}
      </div>}
      {mobile && !fullDay && columns.length > 1 && (
        <div className="mobile-days" role="group" aria-label="표시 요일">
          {columns.map((column, index) => (
            <button
              type="button"
              key={column.id}
              aria-pressed={selected === index}
              onClick={() => setSelected(index)}
            >
              {column.label}
            </button>
          ))}
        </div>
      )}
      <div className="time-grid-scroll" ref={scroll} role="region" aria-label={label} tabIndex={0}>
        <div
          className="time-grid"
          style={{
            gridTemplateColumns: `52px repeat(${Math.max(visible.length, 1)}, minmax(0,1fr))`,
          }}
        >
          <div className="grid-corner">KST</div>
          {visible.map(({ column }) => (
            <div className="grid-heading" key={column.id}>
              {column.header || column.label}
            </div>
          ))}
          {hours.map((hour) => (
            <Fragment key={hour}>
              {!fullDay && hour === (expanded ? 2 : 8) && (
                <div className="night-fold">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setExpanded((value) => !value)}
                  >
                    {expanded ? '새벽 시간대 접기' : '새벽 시간대 펼치기'} <span>02:00–08:00</span>
                  </button>
                  {!expanded && notes.length > 0 && (
                    <span className="night-notes" title={notes.join(' · ')}>
                      {notes.join(' · ')}
                    </span>
                  )}
                </div>
              )}
              <div className="grid-time" data-hour={hour}>
                {time(hour * 60)}
              </div>
              {visible.map(({ column, index }) => (
                <div
                  className="hour-cell"
                  key={column.id}
                  role="group"
                  aria-label={`${column.label} ${time(hour * 60)}~${time((hour + 1) * 60)}`}
                  data-hour={hour}
                >
                  {renderCell(index, hour)}
                </div>
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      <p className="time-range-caption">1시간 단위 선택 · ◐ 부분 가능</p>
    </div>
  )
}
