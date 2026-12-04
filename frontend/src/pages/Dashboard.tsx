import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Copy, Check, UsersRound, LogOut, Crown } from 'lucide-react'
import { api, isTemporaryError } from '../api/client'
import { useAuth, useGroupSession } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import { MonthlyAvailability } from '../features/availability/MonthlyAvailability'
import { LatestPosts } from '../features/board/LatestPosts'
import { PartyNotifications } from '../features/pwa/PartyNotifications'
import { pushApi } from '../api/push'

export function Dashboard() {
  const client = useQueryClient()
  const { session, me, key } = useGroupSession()
  const { forget } = useAuth(), navigate = useNavigate()
  const [calendarBusy, setCalendarBusy] = useState(false)
  const [forgetting, setForgetting] = useState(false), [forgetError, setForgetError] = useState(false)
  const [inviteRequested, setInviteRequested] = useState(false)
  const [copied, setCopied] = useState<'link' | 'code' | null>(null), [copyFailed, setCopyFailed] = useState(false)
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const members = useQuery({ queryKey: [...key, 'members'], queryFn: () => api.members(session!) })
  const isOwner = me.data?.role === 'OWNER'
  const invite = useQuery({ queryKey: [...key, 'invite'], queryFn: () => api.invite(session!),
    enabled: isOwner && inviteRequested, staleTime: 60000 })
  const remove = useMutation({ mutationFn: (id: number) => api.removeMember(session!, id),
    onSuccess: async () => { await client.invalidateQueries({ queryKey: ['group', session!.groupId] }) } })
  async function copyInvite(kind: 'link' | 'code') {
    setInviteRequested(true); setCopyFailed(false)
    try {
      const result = invite.data || (await invite.refetch()).data
      if (!result) return
      await navigator.clipboard.writeText(kind === 'code' ? result.inviteCode
        : `${window.location.origin}/join/${encodeURIComponent(result.inviteCode)}`)
      setCopied(kind)
    } catch { setCopyFailed(true) }
  }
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
    <MonthlyAvailability key={session!.revision} members={members.data} memberId={me.data!.memberId} onBusy={setCalendarBusy} />
    <div className="calendar-support-grid">
      <PartyNotifications key={me.data!.memberId} memberId={me.data!.memberId} promptOnly />
      <section className="card calendar-notification-link"><h2><Bell size={18} />일정 알림</h2><p className="muted small-text">이 기기에서 받을 파티 일정 알림을 설정하세요.</p><Link className="button small" to={'/groups/' + session!.groupId + '/notification-settings'}>알림 설정</Link></section>
      <LatestPosts />
      {isOwner && <section className="card"><h2>초대하기</h2><div className="actions wrap">
        <button className="button" onClick={() => void copyInvite('link')} disabled={invite.isFetching}>{copied === 'link' ? <Check size={16} /> : <Copy size={16} />}{copied === 'link' ? '초대 링크 복사됨' : '초대 링크 복사'}</button>
        <button className="button" onClick={() => void copyInvite('code')} disabled={invite.isFetching}>{copied === 'code' ? '초대 코드 복사됨' : '초대 코드 복사'}</button>
      </div>{invite.error && <Feedback error={invite.error} />}
      {copyFailed && invite.data && <div className="feedback"><label className="full">자동 복사가 지원되지 않습니다. 링크를 선택해 복사하세요.<input aria-label="초대 링크 수동 복사" readOnly value={`${window.location.origin}/join/${encodeURIComponent(invite.data.inviteCode)}`} onFocus={event => event.target.select()} /></label><label className="full">초대 코드<input aria-label="초대 코드 수동 복사" readOnly value={invite.data.inviteCode} onFocus={event => event.target.select()} /></label></div>}
      </section>}
      <details className="card member-card"><summary className="compact-members-summary">파티원 {group.data.memberCount}명 · 내 정보: {me.data!.nickname}</summary>
        <div className="section-head"><h2><UsersRound size={18} />파티원</h2><span className="badge">{group.data.memberCount}명</span></div>
        <ul className="member-list">{members.data.map(member => <li key={member.memberId}>
          <span className={`avatar ${member.role === 'OWNER' ? 'owner' : ''}`}>{member.nickname.slice(0, 1)}</span>
          <div><strong>{member.nickname}{member.memberId === me.data!.memberId && <span className="you-label">나</span>}</strong><span className="small-text muted">{member.role === 'OWNER' ? '파티장' : '멤버'}</span></div>
          {member.role === 'OWNER' && <Crown size={16} className="crown" />}
          {isOwner && member.role !== 'OWNER' && member.memberId !== me.data!.memberId && <button className="button small" disabled={remove.isPending} onClick={() => {
            if (window.confirm(`${member.nickname}님을 강퇴할까요? 일정과 참여 정보는 삭제되고 게시글은 탈퇴한 사용자 명의로 남습니다. 초대 링크로 같은 닉네임을 사용해 새로 참여할 수 있습니다.`)) remove.mutate(member.memberId)
          }}>강퇴</button>}
        </li>)}</ul>
        {remove.error && <Feedback error={remove.error} />}{remove.isSuccess && <p role="status">파티원을 강퇴했습니다.</p>}
      </details>
    </div>
    <button className="leave-button" disabled={calendarBusy || forgetting} onClick={() => void forgetThisDevice()}><LogOut size={14} />이 기기에서 참여 정보 지우기</button>
    {forgetError && <p role="alert" className="feedback error">알림 해제와 참여 정보 삭제를 완료하지 못했어요. 연결을 확인하고 다시 시도해 주세요.</p>}
  </section>
}
