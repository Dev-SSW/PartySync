import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { CalendarDays, Check, Pencil, Sparkles, UsersRound, Vote } from 'lucide-react'
import type { Recruitment } from '../recruitment/api'
import type { MemberAvailability } from '../../types/api'
import { time, weekdayIndex, DAY_LABELS, type ScheduleDay } from '../../utils/schedule'

export function DayAvailabilityPanel({ date, day, own, summary, names, memberId, selectedHours, busy, status, onToggle, onSave, onRecruitment, meetings=[], meetingCount=0,onMeetingSelect }: {
  date: string | null; day?: ScheduleDay; own?: MemberAvailability
  summary: { count: number; total: number; hour: number } | undefined
  names: Map<number, string>; memberId: number; selectedHours: number[]; busy: boolean
  status?: ReactNode; meetings?:Recruitment[]; meetingCount?:number; onMeetingSelect?:(id:number)=>void
  onToggle: (hour: number) => void; onSave: () => void; onRecruitment: () => void
}) {
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!date || !scroll.current) return
    const row = scroll.current.querySelector<HTMLElement>('[data-hour="18"]')
    const first = scroll.current.querySelector<HTMLElement>('[data-hour="0"]')
    if (row && first) scroll.current.scrollTop = row.offsetTop - first.offsetTop
  }, [date])
  return <section className="day-panel" aria-label="날짜 상세">
    <div className="day-panel-heading">
      <h3><CalendarDays size={24} />{date ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 (${DAY_LABELS[weekdayIndex(date)]})` : '날짜를 선택해 주세요'}</h3>
      <span className="source-badge">{date ? own?.source === 'OVERRIDE' ? '예외 일정 적용' : '반복 일정 적용' : '날짜 선택 대기'}</span>
    </div>
    <div className="day-panel-summary">
      <div><UsersRound size={24} /><span><span className="small-text muted">{date ? '최대 동시 가능' : '이번 달 최대 동시 가능'}</span><strong>{summary?.count || 0} / {summary?.total || 0}명</strong></span></div>
      <div><Sparkles size={22} /><span><span className="small-text muted">추천 시간</span><strong>{summary && summary.count > 0 ? `${time(summary.hour * 60)}~${time((summary.hour + 1) * 60)}` : '추천 시간 없음'}</strong></span></div>
    </div>
    {meetings.length>0&&<section className="day-meeting-summary" aria-label="이 날짜 모임">
      <h4>모임 투표</h4>{meetings.map(item=><button type="button" key={item.recruitmentId} disabled={busy} onClick={()=>onMeetingSelect?.(item.recruitmentId)}>
        <span>{new Date(item.startsAt).toLocaleTimeString('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',hour12:false})} · {item.title}</span>
        <span>{item.participatingCount}/{item.capacity}명 · {item.status==='CLOSED'?'마감':item.status==='FULL'?'정원 충족':'진행 중'}</span></button>)}
    </section>}
    <h4>시간대별 가능 인원 및 멤버</h4>
    <div ref={scroll} className="day-hour-scroll" role="region" aria-label="시간대별 멤버 목록" tabIndex={0} data-selected-date={date || ''}>
      {date && Array.from({ length: 24 }, (_, hour) => {
        const info = day?.hours[hour], ids = info?.ids || [], checked = selectedHours.includes(hour)
        const nicknames = ids.map(id => `${names.get(id) || '멤버 ' + id}${id === memberId ? ' (나)' : ''}`).join(', ') || '참여 가능 인원 없음'
        return <button type="button" role="checkbox" aria-checked={checked} key={hour} data-hour={hour}
          className={`day-hour-row ${ids.length ? 'has-members' : 'no-members'} ${checked ? 'selected-hour' : ''}`} disabled={busy}
          aria-label={`${time(hour * 60)}~${time((hour + 1) * 60)} ${ids.length}/${day?.totalMembers || 0}명, ${nicknames}`}
          onClick={() => onToggle(hour)}>
          <span className="hour-check" aria-hidden="true">{checked && <Check size={14} />}</span>
          <span className="hour-label">{time(hour * 60)}<span>~</span>{time((hour + 1) * 60)}</span>
          <span className="hour-members"><span className="hour-count">{ids.length}/{day?.totalMembers || 0}명</span><span>{nicknames}</span></span>
        </button>
      })}
    </div>
    <div className="day-panel-footer">
      {status}
      <div className="day-panel-footer-actions">
        <button type="button" className="button primary" disabled={!date || !selectedHours.length || busy} onClick={onSave}><Pencil size={18} />{busy ? '저장 중…' : '이 날짜 내 일정 수정'}</button>
        <button type="button" className="button day-recruitment-button" disabled={!date || busy || meetingCount===0}
          onClick={onRecruitment}><Vote size={18} />모임 투표</button>
      </div>
    </div>
  </section>
}
