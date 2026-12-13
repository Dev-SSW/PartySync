import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Check, Link2, MoreHorizontal, Plus, Star, UsersRound } from 'lucide-react'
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
import './myPartiesV2.css'

export function MyParties() {
  const account = useAccount(), auth = useAuth(), list = usePartyList(), enter = usePartyEntry()
  const navigate = useNavigate(), client = useQueryClient(), location = useLocation()
  const identity = useRef<number | undefined>(undefined)
  identity.current = account.ready ? account.account!.user.userId : undefined
  const defaults = useDefaultParty(account.account?.user.userId, !account.restoring && (!account.account || account.ready))
  const [storageError, setStorageError] = useState(false)
  const [openMenu, setOpenMenu] = useState<number | null>(null)
  const triggers = useRef(new Map<number, HTMLButtonElement>())
  useEffect(() => {
    if (openMenu === null) return
    const outside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (triggers.current.get(openMenu)?.contains(target) ||
          document.getElementById('party-menu-' + openMenu)?.contains(target)) return
      setOpenMenu(null)
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      triggers.current.get(openMenu)?.focus()
      setOpenMenu(null)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', keydown)
    document.getElementById('party-menu-' + openMenu)?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus()
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', keydown)
    }
  }, [openMenu])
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
    const session = auth.sessions.find(value => value.groupId === party.groupId && value.accountUserId === account.account?.user.userId)
    const guest = party.kind === 'guest'
    const isDefault = defaults.id === party.groupId
    const expanded = openMenu === party.groupId
    const disabledDefault = account.restoring || (!!account.account && !account.ready)
    function setThisDefault() {
      setDefault(party.groupId)
      setOpenMenu(null)
    }
    function connectGuest() {
      if (!account.ready || action.isPending || !party.session) return
      setOpenMenu(null)
      if (window.confirm(party.name + '의 현재 멤버를 ' + account.account!.user.loginId + ' 계정에 연결할까요?'))
        action.mutate({ kind: 'claim', session: party.session })
    }
    return <li key={party.groupId} className="my-party-card my-party-card-v2">
      <div className="my-party-v2-info">
        <span className="party-icon" aria-hidden="true"><UsersRound size={20}/></span>
        <div className="my-party-copy">
          <span className="my-party-v2-role">{guest ? '이 브라우저 · 비회원' : '계정에 연결됨'} / {party.role === 'OWNER' ? '파티장' : '파티원'}</span>
          <div className="my-party-v2-title"><strong>{party.name}</strong>
            {isDefault && <span className="default-badge"><Star size={11} aria-hidden="true"/>기본 파티</span>}
          </div>
          <p className="my-party-v2-nickname">닉네임 {party.nickname}</p>
        </div>
      </div>
      <div className="my-party-actions my-party-v2-actions">
        <button type="button" className="button primary small" disabled={action.isPending}
          onClick={() => { setOpenMenu(null); action.mutate({ kind: 'enter', party }) }}>
          파티 입장 <ArrowRight size={15} aria-hidden="true"/>
        </button>
        {guest ? <button type="button" className="button small" aria-label="계정에 연결하기"
          disabled={!account.ready || action.isPending} onClick={connectGuest}>계정 연결</button>
          : <button type="button" className="button small"
            disabled={disabledDefault} aria-label={isDefault ? '기본 파티 해제' : '기본 파티로 설정'}
            onClick={setThisDefault}>{isDefault ? '기본 해제' : '기본 지정'}</button>}
        <button type="button" className="button small my-party-v2-more"
          aria-label={party.name + ' 추가 작업'} aria-expanded={expanded}
          aria-controls={'party-menu-' + party.groupId}
          ref={node => { if (node) triggers.current.set(party.groupId, node); else triggers.current.delete(party.groupId) }}
          disabled={action.isPending} onClick={() => setOpenMenu(expanded ? null : party.groupId)}>
          <MoreHorizontal size={20} aria-hidden="true"/>
        </button>
      </div>
      {expanded && <div id={'party-menu-' + party.groupId} className="my-party-v2-menu"
        role="group" aria-label={party.name + ' 추가 작업'}>
        {guest ? <button type="button" disabled={disabledDefault} onClick={setThisDefault}>
          <Star size={14} aria-hidden="true"/>{isDefault ? '기본 파티 해제' : '기본 파티로 설정'}
        </button> : session ? <button type="button" disabled={action.isPending}
          onClick={() => { setOpenMenu(null); action.mutate({ kind: 'leave', session }) }}>
          그룹 세션 로그아웃
        </button> : <p className="my-party-v2-menu-note">이 브라우저에 종료할 파티 세션이 없습니다.</p>}
        {!guest && session && <p className="my-party-v2-menu-note">이 브라우저의 파티 세션만 종료합니다.</p>}
        <button type="button" onClick={() => { setOpenMenu(null); triggers.current.get(party.groupId)?.focus() }}>닫기</button>
      </div>}
    </li>
  }
  if (new URLSearchParams(location.search).get('left') === '1') return <section className="page approval-success-screen my-parties-left-v2">
    <div className="card approval-success-card" role="status">
      <span className="approval-success-icon" aria-hidden="true"><Check size={27}/></span>
      <h1>파티에서 나갔습니다</h1>
      <p className="muted">해당 파티 참여 정보가 정리되었습니다. 다른 파티와 계정은 유지됩니다.</p>
      <Link className="button primary" to="/account/groups">내 파티 목록으로 <ArrowRight size={16} aria-hidden="true"/></Link>
    </div>
  </section>
  return <section className="page my-parties-page my-parties-v2">
    <div className="section-head"><div><div className="eyebrow">MY PARTIES</div><h1><UsersRound size={28} />내 파티</h1><p className="muted">참여 중인 파티를 확인하고 새로운 파티에 참여하세요.</p></div>
      <div className="actions wrap"><Link className="button primary" to="/groups/new"><Plus size={17} />새 파티 만들기</Link><Link className="button" to="/join"><Link2 size={17} />초대 링크로 참여</Link></div></div>
    {location.search.includes('deleted=1') && <p role="status" className="feedback success">파티가 삭제되었습니다. 다른 파티는 계속 이용할 수 있습니다.</p>}
    {location.search.includes('left=1') && <p role="status" className="feedback success">파티에서 나왔습니다. 계정과 다른 파티는 그대로 유지됩니다.</p>}
    {location.search.includes('linkFailed') && <p role="alert" className="feedback error">파티는 생성·참여되었지만 계정 연결을 완료하지 못했어요. 비회원 참여 정보는 보관되어 있으니 아래에서 다시 연결하거나 기존 계정 파티로 입장하세요.</p>}
    {list.waiting && <Loading />}{list.error && <Feedback error={list.error} retry={list.retry} />}{action.error && <Feedback error={action.error} />}
    {storageError && <p className="feedback error" role="alert">기본 파티를 저장하지 못했습니다. 브라우저 저장 설정을 확인해 주세요.</p>}
    <div className="my-parties-grid">
      <section className="card linked-parties">
        <div className="my-parties-v2-section-head"><h2>계정에 연결된 파티</h2><span className="my-parties-v2-count">{linked.length}개</span></div>
        <p className="my-parties-v2-desc">로그인한 계정으로 다른 기기에서도 이용할 수 있습니다.</p>
        {account.ready ? !list.waiting && !list.error && !linked.length && <div className="my-parties-v2-empty">
          <UsersRound size={23} aria-hidden="true"/><p>연결된 파티가 없습니다.<br/>새 파티를 만들거나 초대 링크를 이용하세요.</p>
        </div> : !account.restoring && <div className="my-parties-v2-empty">
          <UsersRound size={23} aria-hidden="true"/><p>계정에 로그인하면 연결된 파티가 표시됩니다.</p>
          <Link className="button small" to="/login">로그인</Link>
        </div>}
        <ul className="my-party-scroll">{linked.map(partyCard)}</ul>
      </section>
      <div className="my-parties-side">
        <section className="card guest-parties">
          <div className="my-parties-v2-section-head"><h2>비회원 파티</h2><span className="my-parties-v2-count">{guests.length}개</span></div>
          <p className="my-parties-v2-desc">이 브라우저에 저장된 참여 정보입니다.</p>
          <ul className="my-party-scroll">{guests.map(partyCard)}</ul>
          {!list.waiting && !list.error && !guests.length && <div className="my-parties-v2-empty">
            <p>이 브라우저에 비회원 파티가 없습니다.</p>
          </div>}
          <p className="my-parties-v2-bottom-note">{account.ready
            ? '계정에 연결하면 닉네임·일정·게시글은 유지됩니다.'
            : <>계정 연결은 <Link to="/login">로그인</Link> 후 이용할 수 있습니다.</>}</p>
        </section>
        <aside className="my-parties-v2-tips" aria-label="이용 안내">
          <p><Check size={14} aria-hidden="true"/>기본 파티는 앱을 실행할 때 먼저 열립니다.</p>
          <p><Check size={14} aria-hidden="true"/>비회원 참여 정보는 다른 브라우저와 공유되지 않습니다.</p>
        </aside>
      </div>
    </div>
    <p className="my-parties-v2-session-note"><strong>세션 로그아웃</strong>은 파티 탈퇴가 아닙니다. 회원 파티의 <strong>⋯ 더보기</strong>에서 선택할 수 있습니다.</p>
  </section>
}
