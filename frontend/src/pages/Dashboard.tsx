import { useState } from 'react'
import { isAndroidStandalonePwa } from '../features/pwa/navigation'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { LogOut } from 'lucide-react'
import { api, isTemporaryError } from '../api/client'
import { useAuth, useGroupSession } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import { MonthlyAvailability } from '../features/availability/MonthlyAvailability'
import { PartyNotifications } from '../features/pwa/PartyNotifications'
import { pushApi } from '../api/push'
import { RecruitmentList } from '../features/recruitment/Recruitment'

export function Dashboard() {
  const { session, me, key } = useGroupSession()
  const location = useLocation()
  const { forget } = useAuth(), navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const recruitmentView = params.get('view') === 'recruitment'
  function showView(recruitment: boolean) { const updated = new URLSearchParams(params); if (recruitment) updated.set('view','recruitment'); else updated.delete('view'); setParams(updated, { replace: isAndroidStandalonePwa(), state: location.state }) }
  const [calendarBusy, setCalendarBusy] = useState(false)
  const [forgetting, setForgetting] = useState(false), [forgetError, setForgetError] = useState(false)
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const members = useQuery({ queryKey: [...key, 'members'], queryFn: () => api.members(session!) })
  async function forgetThisDevice() {
    if (!window.confirm('이 기기의 참여 정보와 이 파티의 알림 설정을 지울까요? 계정에 연결한 파티는 로그인 후 다시 입장할 수 있습니다. 비회원은 참여 정보를 복구할 수 없을 수 있습니다.')) return
    setForgetting(true); setForgetError(false)
    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.getRegistration('/')
        const subscription = await registration?.pushManager?.getSubscription()
        if (subscription) await pushApi.unsubscribe(session!, subscription.endpoint)
      }
      forget(session!.groupId); navigate('/')
    } catch { setForgetError(true) }
    finally { setForgetting(false) }
  }
  if (group.isPending || members.isPending) return <Loading />
  if (!group.data || !members.data || (group.error && !isTemporaryError(group.error)) || (members.error && !isTemporaryError(members.error)))
    return <div className="page"><Feedback error={group.error || members.error} retry={() => { void group.refetch(); void members.refetch() }} /></div>
  return <section className="page dashboard monthly-dashboard">
    <h1 className="sr-only">{group.data.name}</h1>
    {(group.error || members.error) && <Feedback error={group.error || members.error} retry={() => { void group.refetch(); void members.refetch() }} />}
    <div className="calendar-view-tabs" role="group" aria-label="캘린더 보기 선택">
      <button type="button" className={!recruitmentView ? 'active' : ''} onClick={() => showView(false)}>가능 시간</button>
      <button type="button" className={recruitmentView ? 'active' : ''} onClick={() => showView(true)}>모임 투표</button>
    </div>
    {recruitmentView
      ? <RecruitmentList />
      : <MonthlyAvailability key={session!.revision} members={members.data} memberId={me.data!.memberId} onBusy={setCalendarBusy} />}
    <PartyNotifications key={me.data!.memberId} memberId={me.data!.memberId} promptOnly />
    <button className="leave-button" disabled={calendarBusy || forgetting} onClick={() => void forgetThisDevice()}><LogOut size={14} />이 기기에서 참여 정보 지우기</button>
    {forgetError && <p role="alert" className="feedback error">알림 해제와 참여 정보 삭제를 완료하지 못했어요. 연결을 확인하고 다시 시도해 주세요.</p>}
  </section>
}
