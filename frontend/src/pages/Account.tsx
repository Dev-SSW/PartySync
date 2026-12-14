import { validPassword } from '../utils/accountInput'
import { AuthIntro } from '../features/account/AuthIntro'
import { PasswordChange } from '../features/account/PasswordChange'
import { RecoveryManager } from './Recovery'
import { accountReturnTo } from '../utils/accountNavigation'
import '../features/account/auth.css'
import './servicePages.css'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useLocation } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { accountApi } from '../api/account'
import { ApiError } from '../api/client'
import { useAccount } from '../features/account/AccountAuth'
import { useAuth } from '../features/member/Auth'
import { Feedback, Loading } from '../components/Feedback'
import { ConfirmationDialog } from '../components/ConfirmationDialog'
import { PolicyModalLink } from './ServicePages'

export function AccountForm({ registering = false }: { registering?: boolean }) {
  const [rememberLogin, setRememberLogin] = useState(true)
  const [ageConfirmed,setAgeConfirmed]=useState(false),[termsAgreed,setTermsAgreed]=useState(false)
  const location = useLocation()
  const candidate = new URLSearchParams(location.search).get('returnTo')
  const returnTo = accountReturnTo(candidate)
  const [loginId, setLoginId] = useState(''), [password, setPassword] = useState(''), [confirm, setConfirm] = useState(''), [validation, setValidation] = useState('')
  const { accept, account, ready, restoring, error, retry } = useAccount(), { sessions } = useAuth(), navigate = useNavigate()
  const mutation = useMutation({ mutationFn: async () => {
    const response = await (registering ? accountApi.register(loginId, password, ageConfirmed, termsAgreed, false) : accountApi.login(loginId, password, rememberLogin))
    accept(response)
    if (registering) {
      try {
        const issued = await accountApi.issueRecovery({ account:true, token:response.accountAccessToken }, password)
        return issued
      } catch {
        // Registration has already committed. Do not retry it and create a duplicate account.
        // The signed-in user can issue codes by re-entering the current password.
        return null
      }
    }
    return null
  }, onSuccess: issued => {
    setPassword(''); setConfirm('')
    navigate(registering ? '/account/recovery/welcome' : returnTo,
      { replace:true, state: registering ? { codes:issued?.codes || [], returnTo, initial:true } : null })
  } })
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!/^[a-z0-9][a-z0-9_]{3,31}$/.test(loginId.trim().toLowerCase())) {
      setValidation('로그인 ID는 영문 소문자·숫자·밑줄 4~32자이며 첫 글자는 영문 또는 숫자여야 합니다.'); return
    }
    if (!validPassword(password)) {
      setValidation('비밀번호는 12자 이상, UTF-8 72바이트 이하로 입력해 주세요. 제어문자는 사용할 수 없습니다.'); return
    }
    if (registering && password !== confirm) { setValidation('비밀번호 확인 값이 일치하지 않습니다.'); return }
    if(registering && (!ageConfirmed||!termsAgreed)){setValidation('만 14세 이상 확인과 이용약관 동의가 필요합니다.');return}
    if (!mutation.isPending) { setValidation(''); mutation.mutate() }
  }
  if (restoring || (account && !ready && !error)) return <Loading />
  if (account && !ready && error) return <Feedback error={error} retry={retry} />
  if (ready) return <section className="page narrow"><h1>계정에 로그인되어 있어요</h1><Link className="button primary" to={returnTo === '/account/groups' ? '/account' : returnTo}>내 계정 보기</Link><p>다른 계정으로 전환하려면 먼저 로그아웃해 주세요.</p></section>
  return <div className="auth-scene"><AuthIntro /><section className="card auth-form-panel"><Link className="back-link" to="/">홈으로 돌아가기</Link><div className="eyebrow">계정으로 시작하기</div><h1>{registering ? '회원가입' : '로그인'}</h1><p className="muted">다른 기기에서도 연결한 파티의 기존 멤버로 다시 입장하세요.</p>{registering && sessions.some(s => !s.accountUserId) && <p className="feedback">가입 후 이 브라우저의 비회원 파티를 연결할 수 있어요. 일정과 작성 글은 유지됩니다.</p>}{new URLSearchParams(location.search).get('passwordChanged') === '1' && <p role="status" className="feedback success">비밀번호가 변경되었습니다. 새 비밀번호로 다시 로그인해 주세요.</p>}<form className="card form-card" onSubmit={submit}>
    <label><span className="auth-field-title">로그인 ID <span className="required" aria-hidden="true">*</span></span><input aria-label="로그인 ID" autoComplete="username" required minLength={4} maxLength={32} value={loginId} onChange={e => setLoginId(e.target.value)} disabled={mutation.isPending} /></label><p className="muted small-text">영문 소문자·숫자·밑줄 4~32자. 첫 글자는 영문 또는 숫자이며 대소문자는 구분하지 않습니다.</p>
    <label><span className="auth-field-title">비밀번호 <span className="required" aria-hidden="true">*</span></span><input aria-label="비밀번호" type="password" autoComplete={registering ? 'new-password' : 'current-password'} required minLength={12} maxLength={72} value={password} onChange={e => setPassword(e.target.value)} disabled={mutation.isPending} /></label>
    {registering && <label><span className="auth-field-title">비밀번호 확인 <span className="required" aria-hidden="true">*</span></span><input aria-label="비밀번호 확인" type="password" autoComplete="new-password" required maxLength={72} value={confirm} onChange={e => setConfirm(e.target.value)} disabled={mutation.isPending} /></label>}
    <p className="muted small-text">12자 이상, UTF-8 72바이트 이하. 한글은 보통 한 글자당 3바이트입니다. {registering ? '가입 직후 일회용 복구 코드 8개를 발급합니다.' : '비밀번호를 잊었다면 보관한 복구 코드로 재설정할 수 있습니다.'}</p>
    {validation && <p role="alert" className="feedback error">{validation}</p>}{mutation.error instanceof ApiError && mutation.error.status === 401 ? <p role="alert" className="feedback error">아이디 또는 비밀번호를 확인해 주세요.</p> : mutation.error && <Feedback error={mutation.error} />}<button className="button primary" disabled={mutation.isPending}>{mutation.isPending ? '처리 중…' : registering ? '회원가입' : '로그인'}</button>
    {!registering && <div className="auth-login-extras"><label className="remember-login"><input type="checkbox" checked={rememberLogin} onChange={e => setRememberLogin(e.target.checked)} />로그인 유지</label>
      <Link className="board-text-link" to={'/recover?returnTo=' + encodeURIComponent(returnTo)}>비밀번호 재설정</Link></div>}
    {registering && <div className="policy-acceptance">
      <label><input type="checkbox" checked={ageConfirmed} onChange={e=>setAgeConfirmed(e.target.checked)}/>만 14세 이상입니다. (필수)</label>
      <label><input type="checkbox" checked={termsAgreed} onChange={e=>setTermsAgreed(e.target.checked)}/><span><PolicyModalLink kind="terms">서비스 이용약관</PolicyModalLink>에 동의합니다. (필수)</span></label>
      <p>개인정보 처리는 <PolicyModalLink kind="privacy">개인정보 처리방침</PolicyModalLink>에서 확인할 수 있습니다.</p>
    </div>}
    <Link className="auth-switch" to={`${registering ? '/login' : '/register'}${location.search}`}>{registering ? '이미 계정이 있나요? 로그인' : '계정이 없으신가요? 회원가입'}</Link><p className="auth-footnote muted small-text">초대 링크를 통해 접속했다면 완료 후 해당 파티 가입 화면으로 돌아갑니다. 비회원 참여는 초대 링크에서 선택할 수 있습니다.</p></form></section></div>
}

export function AccountPage() {
  const { account, ready, restoring, credentials, error, logout, deleteAccount, retry } = useAccount()
  const [deleting, setDeleting] = useState(false), [deletePassword, setDeletePassword] = useState(''), [confirmId, setConfirmId] = useState('')
  const [showRecovery, setShowRecovery] = useState(false)
  const navigate = useNavigate()
  const action = useMutation({ mutationFn: () => logout(), onSuccess: () => navigate('/login') })
  const withdraw = useMutation({ mutationFn: () => deleteAccount(deletePassword), onSuccess: () => navigate('/?accountDeleted=1', { replace: true }) })
  const parties = useQuery({ queryKey:['account','withdraw-owned-parties', account?.user.userId], queryFn:()=>accountApi.groups(credentials!), enabled:deleting&&ready&&!!credentials })
  const recoveryStatus = useQuery({queryKey:['account','recovery-status'],queryFn:()=>accountApi.recoveryStatus(credentials!),enabled:ready&&!!credentials})
  const owned = parties.data?.filter(group => group.role === 'OWNER') || []
  if (restoring) return <Loading />
  if (!account && error) return <section className="page narrow"><Feedback error={error} retry={retry} /></section>
  if (!account) return <section className="page narrow"><h1>계정 로그인이 필요해요</h1><Link className="button primary" to="/login">로그인</Link><Link className="button" to="/register">계정 만들기</Link><p className="muted">비회원 참여 정보는 그대로 유지됩니다.</p><Link className="board-text-link" to="/account/groups">내 파티 보기</Link></section>
  if (!ready) return <section className="page narrow">{error ? <Feedback error={error} retry={retry} /> : <Loading />}</section>
  return <section className="page account-page"><div className="section-head"><div><div className="eyebrow">MY ACCOUNT</div><h1>내 계정</h1><p className="muted">계정 정보와 보안을 관리하세요.</p></div></div>
    <div className="account-security-grid"><div className="account-security-main">
      <section className="card account-identity-card"><h2>기본 정보</h2>
        <div className="account-identity"><span className="profile-avatar" aria-hidden="true">{account.user.loginId.slice(0,1)}</span>
          <div><span className="muted small-text">로그인 ID</span><p><strong>{account.user.loginId}</strong></p></div></div>
      </section>
      <section className="account-security-row"><span className="account-security-row-icon" aria-hidden="true">♢</span>
        <div className="account-security-row-copy"><strong>비밀번호 변경</strong></div><PasswordChange /></section>
      <button type="button" className="account-security-row account-recovery-entry" aria-expanded={showRecovery}
        aria-controls="recovery-account-panel" onClick={()=>setShowRecovery(true)}>
        <span className="account-security-row-icon" aria-hidden="true">♢</span>
        <span className="account-security-row-copy"><strong>복구 코드 관리</strong></span>
        <span className="account-recovery-badge">{recoveryStatus.data?.issued ? recoveryStatus.data.available+'개 사용 가능' : '발급 필요'}</span>
        <span aria-hidden="true">›</span>
      </button>
      <section className="account-security-row"><span className="account-security-row-icon" aria-hidden="true">⇥</span>
        <span className="account-security-row-copy"><strong>이 기기 로그아웃</strong></span>
        <button type="button" className="button small" aria-label="이 기기 로그아웃" disabled={action.isPending} onClick={()=>action.mutate()}>{action.isPending?'로그아웃 중…':'로그아웃'}</button>
        {action.error && <Feedback error={action.error}/>}
      </section>
      <section className="card account-delete"><h2>회원 탈퇴</h2>
        <p className="muted small-text">PartySync 계정과 연결된 파티 정보를 정리합니다. 파티장을 맡고 있다면 먼저 위임하거나 파티를 삭제해야 합니다.</p>
        <button type="button" className="button danger" onClick={()=>{withdraw.reset();setDeletePassword('');setConfirmId('');setDeleting(true)}}>회원 탈퇴</button>
      </section>
    </div>{showRecovery?<RecoveryManager embedded />:
    <aside id="recovery-account-panel" className="card account-guidance" aria-label="안내 사항"><h2>안내 사항</h2>
      <p>✔ 로그인 ID는 변경할 수 없습니다.</p>
      <p>✔ 비밀번호는 주기적으로 변경하는 것이 좋습니다.</p>
      <p>✔ 공용 기기에서는 사용 후 로그아웃하세요.</p>
      <p>✔ 파티에 사용하는 멤버 연결은 계정과 동기화됩니다.</p>
    </aside>}</div>
    {deleting && <ConfirmationDialog title="회원 탈퇴" busy={withdraw.isPending} onClose={() => setDeleting(false)}>
      {parties.isPending ? <Loading/> : parties.error ? <Feedback error={parties.error} retry={()=>void parties.refetch()}/> : owned.length ? <>
        <h3>지금은 회원 탈퇴를 완료할 수 없습니다.</h3>
        <p className="muted">파티장으로 관리 중인 파티가 {owned.length}개 있습니다. 모든 파티의 권한을 다른 멤버에게 위임하거나 파티를 삭제한 뒤 다시 시도해 주세요.</p>
        <ul className="account-owner-groups">{owned.map(group => <li key={group.groupId}><strong>{group.groupName}</strong>
          <span className="badge">파티장</span><Link className="button small" to={'/groups/' + group.groupId + '/members'}>멤버 관리로 이동</Link>
          <Link className="button small" to={'/groups/' + group.groupId + '/settings'}>파티 설정</Link></li>)}</ul>
        <div className="dialog-actions"><button className="button" onClick={() => setDeleting(false)}>나중에 하기</button></div>
      </> : <>
      <p>이 계정의 회원 탈퇴를 진행할까요?</p>
      <p className="muted">모든 연결 파티에서 탈퇴하고 인증 정보를 삭제합니다. 작성한 게시글·댓글은 '탈퇴한 사용자'로 남을 수 있습니다. 복구할 수 없습니다.</p>
      <form onSubmit={event => { event.preventDefault(); if (account && confirmId === account.user.loginId && deletePassword && !withdraw.isPending) withdraw.mutate() }}>
        <label>로그인 ID 확인<input autoComplete="off" required value={confirmId} onChange={event => setConfirmId(event.target.value)}/></label>
        <label>현재 비밀번호<input type="password" autoComplete="current-password" required value={deletePassword} onChange={event => setDeletePassword(event.target.value)}/></label>
        {withdraw.error && <Feedback error={withdraw.error}/>}
        <div className="dialog-actions"><button type="button" className="button" disabled={withdraw.isPending} onClick={() => setDeleting(false)}>취소</button>
          <button className="button danger" disabled={!account || confirmId !== account.user.loginId || !deletePassword || withdraw.isPending}>{withdraw.isPending ? '탈퇴 중…' : '회원 탈퇴'}</button></div>
      </form></>}
    </ConfirmationDialog>}
  </section>
}

