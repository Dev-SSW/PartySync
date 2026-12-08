import { useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, ShieldCheck, Link2, Plus, Star, UsersRound } from 'lucide-react'
import { accountApi } from '../api/account'
import { api, ApiError } from '../api/client'
import { useAccount } from '../features/account/AccountAuth'
import { readAccount } from '../features/account/accountStorage'
import { useAuth } from '../features/member/Auth'
import { usePartyList, accessDenied, type Party } from '../features/party/usePartyList'
import { usePartyEntry } from '../features/party/usePartyEntry'
import { useDefaultParty } from '../features/party/defaultPartyStorage'
import { Feedback, Loading } from '../components/Feedback'
import { readSessions, type Session } from '../features/member/storage'

export function MyParties() {
  const account = useAccount(), auth = useAuth(), list = usePartyList(), enter = usePartyEntry()
  const navigate = useNavigate(), client = useQueryClient(), location = useLocation()
  const identity = useRef<number | undefined>(undefined)
  identity.current = account.ready ? account.account!.user.userId : undefined
  const defaults = useDefaultParty(account.account?.user.userId, !account.restoring && (!account.account || account.ready))
  const [storageError, setStorageError] = useState(false)
  const action = useMutation({ mutationFn: async (operation: { kind: 'enter'; party: Party } | { kind: 'claim' | 'leave'; session: Session }) => {
    if (operation.kind === 'enter') { const id = await enter(operation.party); navigate(`/groups/${id}`); return }
    if (operation.kind === 'leave') {
      await accountApi.logoutMember(operation.session)
      if (readSessions().some(session => session.groupId === operation.session.groupId && session.token === operation.session.token)) auth.forget(operation.session.groupId)
      return
    }
    if (!account.ready || !account.credentials) throw new Error('Account required')
    const ownerId = account.account!.user.userId
    const checkIdentity = () => { if (identity.current !== ownerId || readAccount()?.user.userId !== ownerId) throw new ApiError(409, 'ACCOUNT_CHANGED', 'Account changed') }
    const guest = await api.me(operation.session)
    checkIdentity()
    if (guest.groupId !== operation.session.groupId) throw new Error('Membership mismatch')
    const result = await accountApi.claim(account.credentials, operation.session.token)
    checkIdentity()
    await auth.remember(result, undefined, account.account!.user.userId)
    await client.invalidateQueries({ queryKey: ['account', account.account!.revision, 'groups'] })
  }, onError: error => { if (accessDenied(error)) list.retry() } })
  const linked = list.parties.filter(party => party.kind === 'account')
  const guests = list.parties.filter(party => party.kind === 'guest')
  function setDefault(id: number) {
    try { defaults.set(defaults.id === id ? null : id); setStorageError(false) } catch { setStorageError(true) }
  }
  const partyCard = (party: Party) => {
    const session = auth.sessions.find(session => session.groupId === party.groupId && session.accountUserId === account.account?.user.userId)
    return <li key={party.groupId} className="my-party-card">
      <span className="party-icon"><UsersRound size={24} /></span>
      <div className="my-party-copy"><strong>{party.name}</strong>{defaults.id === party.groupId && <span className="default-badge"><Star size={12} />기본 파티</span>}<p className="muted small-text">{party.nickname} · {party.role === 'OWNER' ? '파티장' : '멤버'}</p></div>
      <div className="my-party-actions">
        <button className="button primary small" disabled={action.isPending} onClick={() => action.mutate({ kind: 'enter', party })}>파티 입장</button>
        {party.kind === 'account' && session && <button className="button small" disabled={action.isPending} onClick={() => action.mutate({ kind: 'leave', session })}>그룹 세션 로그아웃</button>}
        {party.kind === 'guest' && account.ready && <button className="button small" disabled={action.isPending} onClick={() => {
          if (window.confirm(`${party.name}의 현재 멤버를 ${account.account!.user.loginId} 계정에 연결할까요?`)) action.mutate({ kind: 'claim', session: party.session! })
        }}>계정에 연결하기</button>}
        <button className="button small" disabled={account.restoring || (!!account.account && !account.ready)} onClick={() => setDefault(party.groupId)}>{defaults.id === party.groupId ? '기본 파티 해제' : '기본 파티로 설정'}</button>
      </div>
    </li>
  }
  if (new URLSearchParams(location.search).get('left') === '1') return <section className="page approval-success-screen">
    <div className="card approval-success-card" role="status">
      <div className="approval-success-title"><ShieldCheck size={20}/> 파티에서 나갔습니다</div>
      <span className="approval-success-icon"><Check size={27}/></span>
      <h1>파티에서 나갔습니다</h1>
      <p className="muted">해당 파티의 이용 권한·일정·참여 기록은 정리되었습니다. 계정과 다른 파티는 유지됩니다.</p>
      <Link className="button primary" to="/account/groups">내 파티 목록으로</Link>
    </div>
  </section>
  return <section className="page my-parties-page">
    <div className="section-head"><div><div className="eyebrow">MY PARTIES</div><h1><UsersRound size={28} />내 파티</h1><p className="muted">참여 중인 파티를 확인하고,<br className="mobile-break" /> 새로운 파티를 만나보세요.</p></div>
      <div className="actions wrap"><Link className="button primary" to="/groups/new"><Plus size={17} />새 파티 만들기</Link><Link className="button" to="/join"><Link2 size={17} />초대 링크로 참여</Link></div></div>
    {location.search.includes('deleted=1') && <p role="status" className="feedback success">파티가 삭제되었습니다. 다른 파티는 계속 이용할 수 있습니다.</p>}
    {location.search.includes('left=1') && <p role="status" className="feedback success">파티에서 나왔습니다. 계정과 다른 파티는 그대로 유지됩니다.</p>}
    {location.search.includes('linkFailed') && <p role="alert" className="feedback error">파티는 생성·참여되었지만 계정 연결을 완료하지 못했어요. 비회원 참여 정보는 보관되어 있으니 아래에서 다시 연결하거나 기존 계정 파티로 입장하세요.</p>}
    {list.waiting && <Loading />}{list.error && <Feedback error={list.error} retry={list.retry} />}{action.error && <Feedback error={action.error} />}
    {storageError && <p className="feedback error" role="alert">기본 파티를 저장하지 못했습니다. 브라우저 저장 설정을 확인해 주세요.</p>}
    <div className="my-parties-grid">
      <section className="card linked-parties"><h2>계정에 연결된 파티 <span className="badge">{linked.length}개</span></h2>
        {account.ready ? !list.waiting && !list.error && !linked.length && <p className="muted">연결된 파티가 없습니다. 비회원 파티를 연결하거나 새 파티에 참여하세요.</p>
          : !account.restoring && <p className="muted"><Link className="board-text-link" to="/login">로그인</Link>하면 계정에 연결된 파티를 확인할 수 있습니다.</p>}
        <ul className="my-party-scroll">{linked.map(partyCard)}</ul>
        <p className="muted small-text card-bottom-note">그룹 세션 로그아웃은 이 브라우저의 해당 파티 세션만 종료합니다.<br />파티 탈퇴 또는 계정 연결 해제가 아닙니다.</p>
      </section>
      <div className="my-parties-side"><section className="card guest-parties"><h2>이 브라우저의 비회원 파티 연결</h2>
        <p className="muted small-text">계정에 연결하면 닉네임·일정·게시글은 유지되고,<br className="desktop-break" /> 기존 비회원 접근 토큰은 폐기됩니다.</p>
        <ul className="my-party-scroll">{guests.map(partyCard)}</ul>
        {!list.waiting && !list.error && !guests.length && <p className="muted">이 브라우저에 비회원 파티가 없습니다.</p>}
        {!account.ready && !account.restoring && <p className="muted small-text">비회원 파티 연결은 <Link className="board-text-link" to="/login">계정 로그인</Link> 후 이용할 수 있습니다.</p>}
      </section><aside className="card party-usage"><h2>이용 안내</h2><p>파티별 닉네임과 역할은 다를 수 있습니다.</p><p>기본 파티는 설치한 앱을 실행할 때 열립니다.</p><p className="muted small-text">기본 파티는 이 브라우저·계정에 저장됩니다. 비회원 참여 정보는 다른 브라우저에 공유되지 않습니다.</p></aside></div>
    </div>
  </section>
}
