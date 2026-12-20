import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Sparkles } from 'lucide-react'
import { api } from '../../api/client'
import type { CommonAvailability, GroupAvailability, Member } from '../../types/api'
import { Feedback, Loading } from '../../components/Feedback'
import { useGroupSession } from '../member/Auth'
import { useUpdateSafety } from '../pwa/updateSafety'
import { seoulToday, summarizeWeek } from '../../utils/schedule'
import { monthDates, monthRanges, monthStart, monthSummary, moveMonth, recommendedDates, msUntilNextSeoulMidnight } from '../../utils/month'
import { DayAvailabilityPanel } from './DayAvailabilityPanel'
import { MonthCalendar } from './MonthCalendar'
import { recruitmentApi } from '../recruitment/api'
import { RecruitmentCreateModal, RecruitmentForm } from '../recruitment/Recruitment'
import { Modal } from '../../components/Modal'
import { isAndroidStandalonePwa } from '../pwa/navigation'

interface MonthlyProps { members: Member[]; memberId: number; onBusy: (busy: boolean) => void }
export function MonthlyAvailability(props: MonthlyProps) {
  const [params] = useSearchParams()
  const requested = params.get('date')
  const initialDate = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) && Number.isFinite(Date.parse(requested)) && new Date(requested).toISOString().slice(0,10) === requested ? requested : null
  return <MonthlyCalendar key={initialDate || 'current'} {...props} initialDate={initialDate} />
}
function MonthlyCalendar({ members, memberId, onBusy, initialDate }: MonthlyProps & { initialDate: string | null }) {
  const { session, key } = useGroupSession(), client = useQueryClient()
  const [params, setParams] = useSearchParams()
  const location = useLocation(), navigateTo = useNavigate()
  const pwa = isAndroidStandalonePwa()
  // Only Android standalone uses URL-backed modal history. Web keeps its existing local state.
  const requestedMeeting = pwa ? params.get('meetingDate') : null
  const modalFromUrl = requestedMeeting && /^\d{4}-\d{2}-\d{2}$/.test(requestedMeeting)
    && !Number.isNaN(Date.parse(requestedMeeting))
    && new Date(requestedMeeting).toISOString().slice(0, 10) === requestedMeeting
    ? requestedMeeting : null
  const [today, setToday] = useState(seoulToday)
  const [month, setMonth] = useState(() => monthStart(initialDate || seoulToday()))
  useEffect(() => {
    let timer: number
    const refreshToday = () => setToday(seoulToday())
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        refreshToday()
        schedule()
      }, msUntilNextSeoulMidnight())
    }
    const onResume = () => { refreshToday(); schedule() }
    schedule()
    window.addEventListener('focus', onResume)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [])
  const [date, setDate] = useState<string | null>(initialDate)
  const [selectedMeetingId,setSelectedMeetingId]=useState<number|null>(null)
  const [recruitmentDate, setRecruitmentDate] = useState<string | null>(null)
  const openedMeeting = (location.state as {partySyncMeetingAnchor?: {date:string;path:string;index:number}} | null)?.partySyncMeetingAnchor
  const meetingDate = pwa ? modalFromUrl : recruitmentDate
  function openMeeting(date: string,id:number|null=null) {
    setSelectedMeetingId(id)
    if (!pwa) { setRecruitmentDate(date); return }
    const next = new URLSearchParams(params)
    next.set('meetingDate', date)
    const previousState = location.state && typeof location.state === 'object' ? location.state : {}
    const index = window.history.state?.idx
    const anchor = Number.isSafeInteger(index) && index >= 0
      ? {date, path: location.pathname + '?' + next.toString(), index:index+1} : undefined
    setParams(next, { state: {...previousState, partySyncMeetingAnchor: anchor}, preventScrollReset: true })
  }
  function closeMeeting() {
    if (!pwa) { setRecruitmentDate(null); return }
    if (openedMeeting && openedMeeting.date === modalFromUrl &&
        openedMeeting.path === location.pathname + location.search &&
        openedMeeting.index === window.history.state?.idx) { navigateTo(-1); return }
    // External direct URL entry has no internal modal entry to pop.
    const next = new URLSearchParams(params)
    next.delete('meetingDate')
    setParams(next, { replace: true, preventScrollReset: true,
      state: {...(location.state && typeof location.state === 'object' ? location.state : {}), partySyncMeetingAnchor: undefined} })
  }
  const [createAt,setCreateAt]=useState<{date:string;hour:number}|null>(null)
  const [createDirty,setCreateDirty]=useState(false)
  function closeCreate() {
    if(createDirty&&!window.confirm('작성 중인 모임 모집 내용이 저장되지 않았습니다. 이동할까요?'))return
    setCreateAt(null);setCreateDirty(false)
  }
  const [hours, setHours] = useState<number[]>([])
  const [saved, setSaved] = useState(false)
  const inFlight = useRef(false)
  const query = useQuery({ queryKey: [...key, 'month', month], queryFn: async () => {
    const chunks = await Promise.all(monthRanges(month).map(async range => {
      const [availability, common] = await Promise.all([
        api.availability(session!, range.from, range.to), api.common(session!, range.from, range.to),
      ])
      return { availability, common }
    }))
    return {
      availability: { groupId: session!.groupId, days: chunks.flatMap(chunk => chunk.availability.days) } as GroupAvailability,
      common: { groupId: session!.groupId, days: chunks.flatMap(chunk => chunk.common.days) } as CommonAvailability,
    }
  } })
  const calendarDates=monthDates(month)
  const calendarPolls=useQuery({queryKey:[...key,'recruitments','calendar',month],
    queryFn:()=>recruitmentApi.calendar(session!,calendarDates[0],calendarDates.at(-1)!)})
  const calendarMeetings=Array.isArray(calendarPolls.data)?calendarPolls.data:[]
  const selectedMeetings=calendarMeetings.find(day=>day.date===date)
  const save = useMutation({ mutationFn: ({ date, hours }: { date: string; hours: number[] }) => api.addAvailableHours(session!, date, hours),
    onSuccess: async () => {
      setHours([]); setSaved(true)
      await Promise.all(['availability', 'common', 'overrides', 'month', 'attendance'].map(part =>
        client.invalidateQueries({ queryKey: [...key, part], refetchType: 'none' })))
      // 저장 후 GET 실패는 PATCH 재전송과 구분하고 조회만 재시도한다.
      await query.refetch()
    }, onSettled: () => { inFlight.current = false } })
  useUpdateSafety(save.isPending)
  useEffect(() => { onBusy(save.isPending); return () => onBusy(false) }, [onBusy, save.isPending])
  const days = useMemo(() => summarizeWeek(query.data?.common || { groupId: session!.groupId, days: [] }), [query.data?.common, session])
  const currentMonth = useMemo(() => monthSummary(query.data?.common || { groupId: session!.groupId, days: [] }, month), [query.data?.common, month, session])
  const recommendations = recommendedDates(currentMonth, today)
  const selectedDay = days.find(day => day.date === date)
  const own = query.data?.availability.days.find(day => day.date === date)?.members.find(member => member.memberId === memberId)
  const names = new Map(members.map(member => [member.memberId, member.nickname]))
  query.data?.availability.days.find(day => day.date === date)?.members.forEach(member => names.set(member.memberId, member.nickname))
  function select(next: string) { if (save.isPending) return; setDate(next); setHours([]); setSaved(false); save.reset() }
  function navigate(delta: number | 'today') {
    if (save.isPending) return
    setMonth(delta === 'today' ? monthStart(seoulToday()) : moveMonth(month, delta))
    setDate(null); setHours([]); setSaved(false); save.reset()
  }
  return <div className="monthly-workspace">
    {meetingDate && <RecruitmentCreateModal selectedDate={meetingDate} onClose={closeMeeting} historyManaged={pwa} listOnly initialSelection={selectedMeetingId} />}
    {createAt&&<Modal title="모임 투표 만들기" className="recruitment-date-modal" onClose={closeCreate}>
      <RecruitmentForm embedded initialDate={createAt.date} initialHour={createAt.hour} onDraftChange={setCreateDirty}
        onClose={closeCreate} onCreated={()=>{setCreateAt(null);setCreateDirty(false)}}/>
    </Modal>}
    <div className="monthly-heading"><div><h2><CalendarDays size={27} />파티 캘린더</h2><p className="muted">멤버들의 가능한 시간을 한눈에 확인하고,<br className="mobile-break" /> 모이기 좋은 날짜를 찾아보세요.</p></div>
      <div className="month-recommendations" aria-label="이번 달 모이기 좋은 날짜 TOP 3"><strong><Sparkles size={18} />이번 달 모이기 좋은 날짜</strong>
        {recommendations.length ? recommendations.map((item, index) => <button type="button" className="button small" key={item.date} disabled={save.isPending} onClick={() => select(item.date)} aria-label={`추천 날짜 ${item.date} ${item.count}/${item.total}명`}>{index === 0 && '♛ '}{Number(item.date.slice(5, 7))}월 {Number(item.date.slice(8))}일 ({item.count}/{item.total})</button>) : <span className="small-text muted">이달에 남은 추천 날짜가 없습니다.</span>}
      </div>
    </div>
    {query.isPending && <Loading />}
    {query.error && <Feedback error={query.error} retry={() => void query.refetch()} />}
    {calendarPolls.error&&<Feedback error={calendarPolls.error} retry={()=>void calendarPolls.refetch()}/>}
    {save.error && <Feedback error={save.error} retry={() => {
      if (date && hours.length && !inFlight.current) { inFlight.current = true; save.mutate({ date, hours: [...hours].sort((a, b) => a - b) }) }
    }} />}
    <div className="monthly-layout" aria-busy={query.isFetching || save.isPending}>
      <MonthCalendar month={month} days={days} availability={query.data?.availability || { groupId: session!.groupId, days: [] }}
        meetingDates={new Set(calendarMeetings.map(day=>day.date))} memberId={memberId} selected={date} busy={save.isPending || query.isPending || (!query.data && !!query.error)} onSelect={select} onMonth={navigate} />
      <DayAvailabilityPanel date={date} day={selectedDay} own={own} names={names} memberId={memberId} selectedHours={hours} busy={save.isPending}
        status={saved && <p role="status" className="feedback success">{query.error ? '일정은 저장되었습니다. 최신 인원 정보를 다시 불러와 주세요.' : '선택한 시간을 가능한 시간으로 저장했습니다.'}</p>}
        onToggle={hour => { setSaved(false); save.reset(); setHours(current => current.includes(hour) ? current.filter(value => value !== hour) : [...current, hour]) }}
        meetings={selectedMeetings?.meetings??[]} meetingCount={selectedMeetings?.count??0}
        onMeetingSelect={id=>{if(date&&!save.isPending)openMeeting(date,id)}}
        onMeetingList={()=>{if(date&&!save.isPending)openMeeting(date)}}
        onRecruitment={() => { if (date && hours.length && !save.isPending) setCreateAt({date,hour:Math.min(...hours)}) }}
        onSave={() => {
          if (!date || !hours.length || inFlight.current) return
          inFlight.current = true; setSaved(false); save.mutate({ date, hours: [...hours].sort((a, b) => a - b) })
        }} />
    </div>
  </div>
}
