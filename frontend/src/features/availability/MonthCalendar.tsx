import type { CSSProperties } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import type { GroupAvailability } from '../../types/api'
import { CALENDAR_DAY_LABELS, calendarWeekdayClass, DAY_LABELS, weekdayIndex, type ScheduleDay } from '../../utils/schedule'
import { monthDates } from '../../utils/month'

export function MonthCalendar({ today, month, days, availability, memberId, selected, busy, loading, onSelect, onMonth, meetingDates = new Set<string>() }: {
  today: string; meetingDates?:Set<string>; month: string; days: ScheduleDay[]; availability: GroupAvailability; memberId: number
  selected: string | null; busy: boolean; loading: boolean; onSelect: (date: string) => void; onMonth: (delta: number | 'today') => void
}) {
  const dates = monthDates(month)
  const byDate = new Map(days.map(day => [day.date, day]))
  const totalMembers = Math.max(0, ...days.map(day => day.totalMembers))
  const legendCounts = totalMembers <= 6 ? Array.from({ length: totalMembers + 1 }, (_, count) => count) : [...new Set([0, .25, .5, .75, 1].map(ratio => Math.round(ratio * totalMembers)))]
  return <section className="month-calendar-card" aria-label="월간 캘린더">
    <div className="month-toolbar">
      <div className="month-navigation">
        <button type="button" className="icon-button" aria-label="이전 달" disabled={busy} onClick={() => onMonth(-1)}><ChevronLeft size={22} /></button>
        <h3>{Number(month.slice(0, 4))}년 {Number(month.slice(5, 7))}월</h3>
        <button type="button" className="icon-button" aria-label="다음 달" disabled={busy} onClick={() => onMonth(1)}><ChevronRight size={22} /></button>
        <button type="button" className="button small" disabled={busy} onClick={() => onMonth('today')}>오늘</button>
      </div>
      {days.length > 0 && <div className="month-heat-legend" aria-label="1시간 전체 동시 가능 최대 인원 비율"><span>동시 가능 인원 (최대 {totalMembers}명)</span><span className="heat-colors" aria-hidden="true">{legendCounts.map(count => <span key={count}><i style={{ '--heat': totalMembers ? count / totalMembers : 0 } as CSSProperties} /><small>{count}명</small></span>)}</span></div>}
    </div>
    <div className="month-weekdays" aria-hidden="true">{CALENDAR_DAY_LABELS.map(day => <span key={day} className={calendarWeekdayClass(day)}>{day}</span>)}</div>
    <div className="month-date-grid">
      {dates.map(date => {
        const day = byDate.get(date), peak = day?.peak || 0, total = day?.totalMembers || 0
        const own = availability.days.find(day => day.date === date)?.members.find(member => member.memberId === memberId)
        return <button type="button" key={date} data-date={date}
          className={`month-date ${meetingDates.has(date)?'meeting-date':''} ${date.slice(0, 7) !== month.slice(0, 7) ? 'outside-month' : ''} ${selected === date ? 'selected-date' : ''} ${date === today ? 'today-date' : ''}`}
          style={{ '--heat': total > 0 ? peak / total : 0 } as CSSProperties}
          aria-label={`${date} ${day ? `최대 ${peak}/${total}명` : loading ? '가능 인원 조회 중' : '가능 인원 조회 불가'}${date === today ? ', 오늘' : ''}${meetingDates.has(date)?', 모임 투표 있음':''}`}
          aria-current={date === today ? 'date' : undefined} aria-pressed={selected === date}
          disabled={busy || !day} onClick={() => onSelect(date)}>
          <span className={`date-number ${calendarWeekdayClass(DAY_LABELS[weekdayIndex(date)]) || ''}`.trim()}>{Number(date.slice(8))}</span>
          {meetingDates.has(date) && <CalendarDays className="meeting-date-icon" aria-hidden="true" />}
          {own?.slots.length ? <i className="own-day-dot" aria-label="내 일정 있음" /> : null}
          <span className="date-peak">{day ? <>{peak}/{total}<span className="date-count-unit">명</span></> : '–'}</span>
        </button>
      })}
    </div>
    <p className="month-calendar-caption"><span><i className="own-dot-example" />내 일정 등록됨</span><span><i className="own-dot-empty" />내 일정 미등록</span><span><CalendarDays size={12} aria-hidden="true"/>모임 투표 있음</span></p>
  </section>
}
