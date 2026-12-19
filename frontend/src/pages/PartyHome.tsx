import { Link, Navigate, useLocation, useSearchParams } from 'react-router-dom'
import { CalendarDays, CalendarPlus, ChevronRight } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { useGroupSession } from '../features/member/Auth'
import { PartyNotifications } from '../features/pwa/PartyNotifications'
import { recruitmentApi } from '../features/recruitment/api'
import { Feedback, Loading } from '../components/Feedback'
import { Dashboard } from './Dashboard'
import { pwaDetailOrigin } from '../features/pwa/navigation'
import { api } from '../api/client'
import { DailyAttendance } from '../features/attendance/DailyAttendance'

export function PartyHomeEntry() {
  const [params] = useSearchParams()
  // Existing bookmarked and notification URLs must keep their original meaning.
  const location = useLocation()
  if (params.get('view') === 'recruitment') return <Dashboard />
  if (params.has('date') || params.has('meetingDate')) return <Navigate to={location.pathname + '/calendar' + location.search} replace state={location.state} />
  return <PartyHome />
}

function PartyHome() {
  const { session, key, me } = useGroupSession()
  const location = useLocation()
  const base = '/groups/' + session!.groupId
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const query = useQuery({ queryKey: [...key, 'recruitments', 'OPEN', 0],
    queryFn: () => recruitmentApi.list(session!, 'OPEN', 0) })
  const meetings = (query.data?.content ?? []).slice(0, 2)
  const origin = { fromHome: true, partySyncPwaDetailOrigin: pwaDetailOrigin(location) }
  if (group.isPending) return <Loading />
  return <section className="page party-home-page">
    <div className="section-head"><h1>{group.data?.name || session!.name}</h1>
      <Link className="button" to={base + '/calendar'}><CalendarDays size={18} />가능 시간</Link></div>
    {group.error && <Feedback error={group.error} retry={() => void group.refetch()} />}
    <DailyAttendance key={session!.revision}/>
    <section className="card party-home-meetings">
      <div className="section-head party-home-meeting-heading"><h2>모임</h2>
        <div className="party-home-actions">
          <Link className="button small primary" to={base + '/recruitments/new'} state={origin}><CalendarPlus size={16} />모임 투표</Link>
          <Link className="button small" to={base + '?view=recruitment'}>전체 보기</Link>
        </div>
      </div>
      <h3>진행 중인 모임 투표</h3>
      {query.isPending ? <Loading /> : query.error ? <Feedback error={query.error} retry={() => void query.refetch()} /> :
        meetings.length ? <ul className="party-home-meeting-list">{meetings.map(item =>
          <li key={item.recruitmentId}><Link to={base + '/recruitments/' + item.recruitmentId} state={origin}>
            <div><strong>{item.title}</strong><span className="muted small-text">{new Date(item.startsAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}</span></div>
            <span>{item.participatingCount}/{item.capacity}명</span><ChevronRight size={16} />
          </Link></li>)}</ul> : <p className="muted small-text">진행 중인 모임 투표가 없습니다.</p>}
    </section>
    {me.data && <PartyNotifications key={me.data.memberId} memberId={me.data.memberId} promptOnly />}
  </section>
}
