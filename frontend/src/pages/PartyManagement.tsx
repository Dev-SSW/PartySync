import { NotificationSettings } from '../features/notifications/NotificationSettings'
import { InboxPage } from '../features/notifications/Inbox'
import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { pwaDetailOrigin } from '../features/pwa/navigation'
import { usePwaParentLink } from '../features/pwa/usePwaParentLink'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, CircleHelp, Copy, Crown, LogOut, MailPlus, MessageSquare, Settings, Star, UsersRound } from 'lucide-react'
import { api } from '../api/client'
import { useGroupSession } from '../features/member/Auth'
import { useAccount } from '../features/account/AccountAuth'
import { useDefaultParty } from '../features/party/defaultPartyStorage'
import { useUnsaved } from '../hooks/useUnsaved'
import { Feedback, Loading } from '../components/Feedback'
import { ConfirmationDialog } from '../components/ConfirmationDialog'
import { TargetReportDialog } from '../features/support/TargetReportDialog'
import { notifyPartyChange } from '../features/party/partyChanges'
import type { Session } from '../features/member/storage'
import type { Member } from '../types/api'
import '../features/party/management.css'

const dateLabel = (value?: string) => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(value)) : '—'

/** Restore the adjacent management page; direct entry uses the canonical parent. */
function ManagementBackLink() {
  const { session } = useGroupSession()
  const parent = usePwaParentLink('/groups/'+session!.groupId+'/manage')
  return <Link className="back-link" {...parent}>
    <ArrowLeft size={16}/>파티 관리로
  </Link>
}
export function PartyManagement() {
  const { session, me } = useGroupSession()
  const location = useLocation()
  const base = `/groups/${session!.groupId}`
  return <section className="page management-page"><h1>파티 관리</h1><p className="muted">파티원과 초대 정보를 관리하세요.</p>
    <div className="management-links">{[
      { path: '/members', label: '멤버 관리', icon: UsersRound, description: '파티원과 역할 확인' },
      { path: '/invite', label: '초대하기', icon: MailPlus, description: '초대 링크와 코드' },
      { path: '/settings', label: '파티 설정', icon: Settings, description: '파티 정보와 기본 파티 설정' },
      ...(me.data?.role==='OWNER'?[{path:'/discord',label:'Discord 연동',icon:MessageSquare,description:'모임 자동 전송 및 웹훅 설정'}]:[]),
      { path: '/help', label: '도움말', icon: CircleHelp, description: '일정과 파티 이용 안내' },
    ].map(({ path, label, icon: Icon, description }) => <Link className="card management-link" key={path} to={base + path} state={{partySyncPwaDetailOrigin:pwaDetailOrigin(location)}}><Icon size={24} /><span><strong>{label}</strong><span className="muted small-text">{description}</span></span></Link>)}</div>
  </section>
}
export function PartyMembers() {
  const { session, me, key } = useGroupSession(), client = useQueryClient()
  const [target, setTarget] = useState<Member | null>(null), [nextOwner, setNextOwner] = useState<Member | null>(null), [editing, setEditing] = useState(false), [nickname, setNickname] = useState('')
  const [reportMember,setReportMember] = useState<Member|null>(null)
  const [transferDoneName, setTransferDoneName] = useState('')
  const members = useQuery({ queryKey: [...key, 'members'], queryFn: () => api.members(session!) })
  const refresh = async () => {
    notifyPartyChange({ groupId: session!.groupId })
    await client.invalidateQueries({ queryKey: ['group', session!.groupId] })
  }
  const rename = useMutation({ mutationFn: () => api.rename(session!, nickname.trim().normalize('NFC')),
    onSuccess: async () => { setEditing(false); await refresh() } })
  const remove = useMutation({ mutationFn: (id: number) => api.removeMember(session!, id),
    onSuccess: async () => { setTarget(null); await refresh() } })
  const transfer = useMutation({ mutationFn: (id: number) => api.transferOwner(session!, id),
    onSuccess: async () => { setTransferDoneName(nextOwner?.nickname || '새 파티장'); setNextOwner(null); await refresh() } })
  const normalized = nickname.trim().normalize('NFC')
  if (transfer.isSuccess) return <section className="page management-page"><ManagementBackLink/><h1><UsersRound size={28}/>멤버 관리</h1>
    <div className="card approval-success-card approval-success-owner" role="status"><span className="approval-success-icon"><Check size={27}/></span>
      <h2>파티장 권한을 위임했습니다</h2>
      <p className="muted">새 파티장: {transferDoneName} · 내 역할: 일반 멤버</p>
      <div className="approval-success-actions"><Link className="button" to={'/groups/'+session!.groupId+'/settings'}>파티 설정으로 이동</Link>
        <button className="button primary" onClick={()=>{setTransferDoneName('');transfer.reset()}}>멤버 목록 확인</button></div>
    </div></section>
  return <section className="page management-page"><ManagementBackLink/><h1><UsersRound size={28} />멤버 관리</h1><p className="muted">파티원과 역할을 확인하고, 내 닉네임을 변경하세요.</p>
    <div className="management-grid"><div className="card member-card"><h2>파티 멤버 <span className="badge">{members.data?.length ?? '—'}명</span></h2>
      {members.isPending ? <Loading /> : !members.data ? <Feedback error={members.error} retry={() => void members.refetch()} /> : <>
        {members.error && <Feedback error={members.error} retry={() => void members.refetch()} />}
        <ul className="management-member-list" aria-label="파티 멤버">{members.data.map(member => <li key={member.memberId}>
          <span className="profile-avatar" aria-hidden="true">{member.nickname.slice(0, 1)}</span>
          <div><strong>{member.nickname}</strong>{member.memberId === me.data!.memberId && <span className="badge self-badge">나</span>}
            <p className="muted small-text"><span className={member.role === 'OWNER' ? 'owner-role' : ''}>{member.role === 'OWNER' ? '파티장' : '멤버'}</span> · 가입 {dateLabel(member.joinedAt)}</p></div>
          {member.memberId !== me.data!.memberId &&
            <div className="member-admin-actions">
              <button type="button" className="button small" aria-label={`${member.nickname} 파티원 신고`} onClick={()=>setReportMember(member)}>신고</button>
              {me.data!.role === 'OWNER' && member.role !== 'OWNER' && <>
                <button className="button small" disabled={remove.isPending || transfer.isPending}
                  onClick={() => { transfer.reset(); setNextOwner(member) }}><Crown size={15}/>권한 위임</button>
                <button className="button small danger" disabled={remove.isPending || transfer.isPending} onClick={() => { remove.reset(); setTarget(member) }}>강퇴</button>
              </>}
            </div>}
        </li>)}</ul>
      </>}{remove.isSuccess && <p role="status">파티원을 강퇴했습니다.</p>}
    </div><aside className="card nickname-card"><h2>내 파티 닉네임</h2><p className="muted small-text">이 파티에서 사용하는 나의 이름입니다.<br />다른 파티의 닉네임은 바뀌지 않습니다.</p>
      {editing ? <form onSubmit={event => { event.preventDefault(); if (normalized && normalized.length <= 50 && normalized !== me.data!.nickname && !rename.isPending) rename.mutate() }}>
        <label htmlFor="party-nickname">닉네임<input id="party-nickname" value={nickname} maxLength={50} required disabled={rename.isPending} onChange={event => setNickname(event.target.value)} /></label>
        <p className="muted small-text">{nickname.length}/50 · 같은 파티에서 중복 사용할 수 없습니다.</p>
        {rename.error && <Feedback error={rename.error} />}
        <div className="actions"><button className="button primary" disabled={!normalized || normalized === me.data!.nickname || rename.isPending}>{rename.isPending ? '저장 중…' : '저장'}</button><button type="button" className="button" disabled={rename.isPending} onClick={() => setEditing(false)}>취소</button></div>
      </form> : <><strong className="current-nickname">{me.data!.nickname}</strong><button className="button" onClick={() => { setNickname(me.data!.nickname); rename.reset(); setEditing(true) }}>닉네임 수정</button></>}
      {rename.isSuccess && !editing && <p role="status">닉네임을 변경했습니다.</p>}
      {transfer.isSuccess && <p role="status">파티장 권한을 위임했습니다. 이제 파티에서 나갈 수 있습니다.</p>}
    </aside></div>
    {nextOwner && <ConfirmationDialog title="파티장 권한 위임" busy={transfer.isPending} onClose={() => setNextOwner(null)}>
      <p><strong>{nextOwner.nickname}</strong>님을 새 파티장으로 지정할까요?</p>
      <p className="muted">확정하면 해당 멤버가 파티장이 되고, 현재 파티장은 일반 멤버가 됩니다. 이후 파티에서 나갈 수 있습니다.</p>
      {transfer.error && <Feedback error={transfer.error} />}
      <div className="dialog-actions"><button className="button" disabled={transfer.isPending} onClick={() => setNextOwner(null)}>취소</button>
        <button className="button primary" disabled={transfer.isPending} onClick={() => transfer.mutate(nextOwner.memberId)}>{transfer.isPending ? '위임 중…' : '권한 위임'}</button></div>
    </ConfirmationDialog>}
    {target && <ConfirmationDialog title="멤버 강퇴" busy={remove.isPending} onClose={() => setTarget(null)}>
      <p><strong>{target.nickname}</strong>님을 이 파티에서 강퇴할까요?</p><p className="muted">일정·파티 세션·푸시 구독은 삭제됩니다. 작성한 게시글과 댓글은 ‘탈퇴한 사용자’로 남습니다.</p><p className="muted small-text">초대 코드로 다시 가입할 수 있습니다.</p>
      {remove.error && <Feedback error={remove.error} />}
      <div className="dialog-actions"><button className="button" disabled={remove.isPending} onClick={() => setTarget(null)}>취소</button><button className="button danger" disabled={remove.isPending} onClick={() => remove.mutate(target.memberId)}>{remove.isPending ? '강퇴 중…' : '강퇴하기'}</button></div>
    </ConfirmationDialog>}
    {reportMember&&<TargetReportDialog targetType="MEMBER" targetId={reportMember.memberId} targetLabel={`파티원: ${reportMember.nickname}`} onClose={()=>setReportMember(null)}/>}
  </section>
}
export function PartyInvite() {
  const { session, me, key } = useGroupSession()
  const owner = me.data!.role === 'OWNER'
  const invite = useQuery({ queryKey: [...key, 'invite'], queryFn: () => api.invite(session!), enabled: owner, staleTime: 60000 })
  const [copied, setCopied] = useState(''), [failed, setFailed] = useState(false)
  const link = invite.data ? `${window.location.origin}/join/${encodeURIComponent(invite.data.inviteCode)}` : ''
  async function copy(value: string, label: string) {
    setCopied('')
    try { await navigator.clipboard.writeText(value); setCopied(label); setFailed(false) }
    catch { setFailed(true) }
  }
  return <section className="page management-page"><ManagementBackLink/><h1><MailPlus size={28} />초대하기</h1>
    {!owner ? <div className="card"><p>초대 링크와 코드는 파티장만 확인할 수 있습니다.</p><p className="muted">파티장에게 초대를 요청해 주세요.</p></div>
      : invite.isPending ? <Loading /> : !invite.data ? <Feedback error={invite.error} retry={() => void invite.refetch()} /> : <div className="card form-card">
        {invite.error && <Feedback error={invite.error} retry={() => void invite.refetch()} />}
        <p className="muted">초대 링크나 코드를 파티원에게 전달하세요.</p>
        <label>초대 링크<input readOnly value={link} onFocus={event => event.target.select()} /></label>
        <button type="button" className="button primary" onClick={() => void copy(link, '링크')}><Copy size={17} />초대 링크 복사</button>
        <label>초대 코드<input readOnly value={invite.data.inviteCode} onFocus={event => event.target.select()} /></label>
        <button type="button" className="button" onClick={() => void copy(invite.data!.inviteCode, '코드')}>초대 코드 복사</button>
        {copied && <p role="status">초대 {copied}를 복사했습니다.</p>}
        {failed && <p role="alert" className="feedback error">자동 복사가 지원되지 않습니다. 위 주소나 코드를 선택해 복사해 주세요.</p>}
        <div className="invite-guide"><h2>이렇게 참여하세요</h2><ol><li>친구에게 초대 링크나 코드를 전달하세요.</li><li>링크를 열거나 참여 화면에 코드를 입력합니다.</li><li>회원·비회원을 선택하고 파티 닉네임을 입력하면 참여할 수 있습니다.</li></ol></div><p className="muted small-text">카카오톡에서 링크를 연 경우 외부 브라우저와 앱 설치 안내를 이용할 수 있습니다.</p>
      </div>}
  </section>
}
export function PartySettings() {
  const { session, me, key } = useGroupSession(), account = useAccount(), navigate = useNavigate(), client = useQueryClient()
  const group = useQuery({ queryKey: [...key, 'details'], queryFn: () => api.group(session!) })
  const members = useQuery({ queryKey: [...key, 'members'], queryFn: () => api.members(session!) })
  const defaults = useDefaultParty(account.account?.user.userId, !account.restoring && (!account.account || account.ready))
  const [failed, setFailed] = useState(false), [editing, setEditing] = useState(false)
  const [name, setName] = useState(''), [description, setDescription] = useState('')
  const [deleting, setDeleting] = useState(false), [confirmation, setConfirmation] = useState('')
  const [leaving, setLeaving] = useState(false)
  const owner = me.data!.role === 'OWNER'
  const save = useMutation({ mutationFn: () => api.updateGroup(session!, { name: name.trim().normalize('NFC'), description: description.trim().normalize('NFC') }),
    onSuccess: value => {
      client.setQueryData([...key, 'details'], value)
      notifyPartyChange({ groupId: session!.groupId, name: value.name })
      setEditing(false)
    } })
  const remove = useMutation({ mutationFn: () => api.deleteGroup(session!, confirmation),
    onSuccess: () => { notifyPartyChange({ groupId: session!.groupId, deleted: true }); navigate('/account/groups?deleted=1', { replace: true }) } })
  const leave = useMutation({ mutationFn: (departed: Session) => api.leaveGroup(departed),
    onSuccess: (_data, departed) => { if (defaults.id === departed.groupId) defaults.set(null); notifyPartyChange({ groupId: departed.groupId, left: true, accountUserId: departed.accountUserId ?? null }); navigate('/account/groups?left=1', { replace: true }) } })
  const dirty = !!group.data && (name !== group.data.name || description !== (group.data.description || ''))
  useUnsaved(editing && dirty && !save.isSuccess, '저장하지 않은 파티 설정이 있습니다. 이동할까요?')
  const canSave = dirty && !!name.trim() && name.length <= 100 && description.length <= 2000 && !save.isPending
  return <section className="page management-page"><ManagementBackLink/><h1><Settings size={28} />파티 설정</h1><p className="muted">파티 정보와 기본 파티를 관리하세요.</p>
    {group.isPending ? <Loading /> : !group.data ? <Feedback error={group.error} retry={() => void group.refetch()} /> : <div className="management-grid settings-grid">
      <div className="card party-information"><div className="section-head"><h2>파티 정보</h2>{owner && !editing && <button className="button" onClick={() => { setName(group.data.name); setDescription(group.data.description || ''); save.reset(); setEditing(true) }}>수정하기</button>}</div>
        {group.error && <Feedback error={group.error} retry={() => void group.refetch()} />}
        {editing ? <form className="party-edit-form" onSubmit={event => { event.preventDefault(); if (canSave) save.mutate() }}>
          <label htmlFor="party-name">파티명<input id="party-name" required maxLength={100} value={name} disabled={save.isPending} onChange={event => setName(event.target.value)} /></label><p className="input-count">{name.length}/100</p>
          <label htmlFor="party-description">파티 소개<textarea id="party-description" rows={6} maxLength={2000} value={description} disabled={save.isPending} onChange={event => setDescription(event.target.value)} /></label><p className="input-count">{description.length}/2,000</p>
          {save.error && <Feedback error={save.error} />}
          <div className="actions"><button className="button primary" disabled={!canSave}>{save.isPending ? '저장 중…' : '저장'}</button><button type="button" className="button" disabled={save.isPending} onClick={() => setEditing(false)}>취소</button></div>
        </form> : <dl className="party-details"><dt>파티명</dt><dd>{group.data.name}</dd><dt>파티 소개</dt><dd>{group.data.description || '소개가 없습니다.'}</dd><dt>생성일</dt><dd>{dateLabel(group.data.createdAt)}</dd><dt>파티장</dt><dd>{members.data?.filter(member => member.role === 'OWNER').map(member => member.nickname).join(', ') || '—'}</dd><dt>멤버 수</dt><dd>{group.data.memberCount}명</dd></dl>}
        {!editing && save.isSuccess && <p role="status">파티 정보를 저장했습니다.</p>}
        {members.error && <Feedback error={members.error} retry={() => void members.refetch()} />}
      </div><div className="settings-side"><div className="card"><h2>기본 파티 설정</h2><p className="muted">{defaults.id === session!.groupId ? '현재 기본 파티로 설정되어 있습니다.' : '현재 기본 파티로 설정되어 있지 않습니다.'}</p>
        <button type="button" className="button" aria-pressed={defaults.id === session!.groupId} disabled={account.restoring || (!!account.account && !account.ready)} onClick={() => {
          try { defaults.set(defaults.id === session!.groupId ? null : session!.groupId); setFailed(false) } catch { setFailed(true) }
        }}><Star size={17} />{defaults.id === session!.groupId ? '기본 파티 해제' : '기본 파티로 설정'}</button>
        {failed && <p role="alert" className="feedback error">기본 파티를 저장하지 못했습니다. 브라우저 저장 설정을 확인해 주세요.</p>}
        <p className="muted small-text">기본 파티는 이 브라우저·계정에 저장되며, 설치한 앱을 실행할 때 열립니다. 다른 파티에 입장해도 바뀌지 않습니다.</p>
      </div><div className="card party-leave">
        <h2><LogOut size={20}/>파티 나가기</h2>
        <p className="muted">이 파티에서만 탈퇴하며 다른 파티와 계정은 유지됩니다. 일정과 참여 기록은 정리되고 작성한 글은 익명화되어 남을 수 있습니다.</p>
        <button className={owner ? 'button' : 'button danger'} disabled={editing} onClick={() => { leave.reset(); setLeaving(true) }}>파티 나가기</button>
      </div>{owner && <div className="card party-danger"><h2>파티 삭제</h2><p className="muted">멤버와 모든 파티 데이터가 삭제됩니다.<br />삭제한 파티는 복구할 수 없습니다.</p><button className="button danger" disabled={editing} onClick={() => { setConfirmation(''); remove.reset(); setDeleting(true) }}>파티 삭제</button></div>}</div>
    </div>}
    {leaving && <ConfirmationDialog title="파티 나가기" busy={leave.isPending} onClose={() => setLeaving(false)}>
      {owner ? <>
        <h3>지금은 파티를 나갈 수 없습니다.</h3>
        <p className="muted">현재 파티장이므로 다른 멤버에게 파티장 권한을 위임한 후 나갈 수 있습니다.</p>
        {members.data?.length === 1 && <p role="status" className="feedback">위임할 멤버가 없습니다. 혼자 남은 파티는 먼저 파티를 삭제한 뒤 나갈 수 있습니다.</p>}
        <div className="dialog-actions"><button className="button" onClick={() => setLeaving(false)}>취소</button>
          <Link className="button primary" to={'/groups/' + session!.groupId + (members.data?.length === 1 ? '/settings' : '/members')} onClick={() => setLeaving(false)}>{members.data?.length === 1 ? '파티 삭제하기' : '멤버 관리로 이동'}</Link></div>
      </> : <>
        <p>정말 이 파티에서 탈퇴할까요?</p>
        <p className="muted">해당 파티의 인증과 일정, 모임 응답, 알림 설정이 해제됩니다. 게시판 투표 참여는 익명화되어 집계에 남습니다. 이미 작성한 게시글·댓글·채팅은 익명화된 작성자로 남을 수 있습니다.</p>
        {leave.error && <Feedback error={leave.error}/>}
        <div className="dialog-actions"><button className="button" disabled={leave.isPending} onClick={() => setLeaving(false)}>취소</button>
          <button className="button danger" disabled={leave.isPending} onClick={() => leave.mutate(session!)}>{leave.isPending ? '처리 중…' : '파티 나가기'}</button></div>
      </>}
    </ConfirmationDialog>}
    {deleting && group.data && <ConfirmationDialog title="파티 삭제" busy={remove.isPending} onClose={() => setDeleting(false)}>
      <p><strong>{group.data.name}</strong> 파티를 삭제할까요?</p><p className="muted">모든 멤버·일정·게시글·댓글·초대 코드·파티 세션·푸시 구독이 삭제되며 복구할 수 없습니다.</p><p className="muted small-text">회원 계정과 다른 파티의 데이터는 유지됩니다.</p>
      <form onSubmit={event => { event.preventDefault(); if (confirmation === group.data!.name && !remove.isPending) remove.mutate() }}>
        <label htmlFor="delete-party-name">확인을 위해 현재 파티 이름을 입력해 주세요<input id="delete-party-name" value={confirmation} autoComplete="off" disabled={remove.isPending} onChange={event => setConfirmation(event.target.value)} /></label>
        {remove.error && <Feedback error={remove.error} />}
        <div className="dialog-actions"><button type="button" className="button" disabled={remove.isPending} onClick={() => setDeleting(false)}>취소</button><button className="button danger" disabled={confirmation !== group.data.name || remove.isPending}>{remove.isPending ? '삭제 중…' : '영구 삭제'}</button></div>
      </form>
    </ConfirmationDialog>}
  </section>
}
export function PartyHelp() {
  return <section className="page management-page"><ManagementBackLink/><h1>도움말</h1><div className="card help-copy">
    <h2>함께할 시간 찾기</h2><p>반복 일정 설정에서 매주 가능한 시간을 저장하세요. 날짜별로 다른 일정은 캘린더의 내 일정 수정에서 설정할 수 있습니다.</p>
    <p>화면은 1시간 단위로 수정하며, 수정하지 않은 기존 30분 일정은 유지됩니다. 날짜별 예외는 해당 날짜의 반복 일정보다 우선합니다.</p>
    <h2>파티와 참여 정보</h2><p>상단 파티 이름을 눌러 다른 파티로 이동할 수 있습니다. 파티를 전환해도 기본 파티는 바뀌지 않습니다.</p>
    <p>비회원 참여 정보는 이 브라우저에 보관됩니다. 다른 기기에서 이용하려면 내 파티에서 계정에 연결하세요.</p>
    <h2>일정 알림</h2><p>파티의 일정 알림에서 이 기기의 알림 수신 여부를 선택할 수 있습니다. 설치가 필요한 환경에서는 앱 설치 안내를 확인하세요.</p>
  </div></section>
}
export function Notifications() { return <InboxPage />
}
export function PartyNotificationPage() {
  const { me } = useGroupSession()
  return <InboxPage groupId={me.data!.groupId} />
}

export function PartyPushSettings() { const { me } = useGroupSession(); return <NotificationSettings groupId={me.data!.groupId} memberId={me.data!.memberId} /> }
