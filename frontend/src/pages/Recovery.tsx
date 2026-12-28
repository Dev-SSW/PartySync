import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useUnsaved } from '../hooks/useUnsaved'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, Check, ClipboardCopy, Download, KeyRound, RefreshCcw } from 'lucide-react'
import { accountApi, type RecoveryStatus } from '../api/account'
import { useAccount } from '../features/account/AccountAuth'
import { AuthIntro } from '../features/account/AuthIntro'
import { passwordLengthMessage, validPassword } from '../utils/accountInput'
import { accountReturnTo } from '../utils/accountNavigation'
import { Feedback, Loading } from '../components/Feedback'
import { ConfirmationDialog } from '../components/ConfirmationDialog'
import '../features/account/auth.css'
import './recovery.css'
import './recoveryV2.css'

type IssuedState = { codes: string[]; returnTo?: string; initial?: boolean } | null
const codeFormat = /^([0-9A-Fa-f]{4}-){7}[0-9A-Fa-f]{4}$/

function CodeRows({ codes }: { codes: string[] }) {
  return <ol className="recovery-code-grid" aria-label="이번에 발급한 복구 코드">
    {codes.map((code, index) => <li key={index} className="recovery-v2-code-row">
      <span className="recovery-v2-code-number">{String(index + 1).padStart(2, '0')}</span>
      <code>{code.slice(0, 20)}<wbr />{code.slice(20)}</code>
    </li>)}
  </ol>
}

/** Codes never enter localStorage/sessionStorage and route history state is cleared on entry. */
/** Registration is complete; the already issued secret is only handed to its one-time display. */

export function SignupComplete() {
  const location = useLocation(), navigate = useNavigate()
  const [issued] = useState(() => {
    const state = location.state as IssuedState
    return Array.isArray(state?.codes) && state.codes.length === 8 ? [...state.codes] : []
  })
  const [destination] = useState(() => (location.state as IssuedState)?.returnTo || '/account')
  const [fromRegistration] = useState(() => (location.state as IssuedState)?.initial === true)
  // Clear browser history state without clearing one-time codes still held in component memory.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { navigate(location.pathname, { replace: true, state: null }) }, [])
  if (!fromRegistration) return <section className="recovery-v2-closed-layout">
    <div className="card recovery-v2-closed-card">
      <div className="recovery-v2-eyebrow">계정 보호</div>
      <h1>가입 완료 화면이 종료되었습니다</h1>
      <p>가입은 완료되었습니다. 복구 코드 상태는 내 계정에서 확인할 수 있습니다.</p>
      <Link className="button primary recovery-v2-main-action" to="/account">내 계정으로 이동 <ArrowRight size={17} aria-hidden="true" /></Link>
      <Link className="recovery-v2-secondary-link" to="/login">로그인 화면으로</Link>
    </div>
  </section>
  return <div className="auth-scene recovery-v2-scene">
    <AuthIntro/>
    <section className="card auth-form-panel recovery-v2-signup">
      <span className="recovery-v2-success"><Check size={28} aria-hidden="true"/></span>
      <div className="recovery-v2-eyebrow">계정 보호 · 1/2</div>
      <h1>회원가입이 완료되었습니다</h1>
      <p className="recovery-v2-lead">계정을 안전하게 사용하려면 복구 코드 8개를 확인하고 보관하세요.</p>
      <p className="recovery-v2-notice">복구 코드는 발급 시 한 번만 확인할 수 있습니다. 이메일이나 전화번호로는 계정을 복구할 수 없습니다.</p>
      <button type="button" className="button primary recovery-v2-main-action" onClick={() => navigate(issued.length ? '/account/recovery/issued' : '/account/recovery', { replace: true, state: issued.length ? { codes: issued, returnTo: destination, initial: true } : null })}>
        {issued.length ? '복구 코드 확인하기' : '복구 코드 발급하기'} <ArrowRight size={17} aria-hidden="true"/>
      </button>
      <p className="recovery-v2-quiet">로그인한 상태라면 복구 코드를 새로 발급할 수 있습니다.</p>
    </section>
  </div>
}

export function RecoveryIssued() {
  const location = useLocation(), navigate = useNavigate()
  const [codes] = useState<string[]>(() => {
    const state = location.state as IssuedState
    return Array.isArray(state?.codes) && state!.codes.length === 8 ? [...state!.codes] : []
  })
  const [destination] = useState(() => (location.state as IssuedState)?.returnTo || '/account')
  const [initial] = useState(() => (location.state as IssuedState)?.initial === true)
  const [confirmed, setConfirmed] = useState(false), [copied, setCopied] = useState(false)
  useUnsaved(codes.length>0 && !confirmed,
    '복구 코드를 아직 저장하지 않았습니다. 지금 나가면 원본을 다시 확인할 수 없습니다. 나가시겠어요?')
  const [copyError, setCopyError] = useState(false)
  // Sensitive codes exist only in component memory; never retain them in history.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { navigate(location.pathname, { replace: true, state: null }) }, [])
  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.map((code, i) => String(i + 1).padStart(2, '0') + '. ' + code).join('\n'))
      setCopied(true); setCopyError(false)
    } catch { setCopyError(true) }
  }
  function saveFile() {
    const blob = new Blob(['PartySync 복구 코드 (각 1회 사용)\n\n', ...codes.map((code, i) => String(i + 1).padStart(2, '0') + '. ' + code + '\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a'); link.href = url; link.download = 'partysync-recovery-codes.txt'; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  if (!codes.length) return <section className="recovery-v2-closed-layout">
    <div className="card recovery-v2-closed-card">
      <div className="recovery-v2-eyebrow">복구 코드</div>
      <h1>복구 코드 표시가 종료되었습니다</h1>
      <p>발급된 복구 코드의 원본은 다시 볼 수 없습니다. 로그인 상태라면 새 코드를 발급할 수 있습니다.</p>
      <p className="recovery-v2-notice recovery-v2-notice-warning">새로 발급하면 기존 복구 코드 8개가 모두 무효화됩니다.</p>
      <Link className="button primary recovery-v2-main-action" to="/account/recovery">복구 코드 관리 <ArrowRight size={17} aria-hidden="true"/></Link>
      <Link className="recovery-v2-secondary-link" to="/account">내 계정으로</Link>
    </div>
  </section>
  const content = <>
    <div className="recovery-v2-code-head"><strong>일회용 코드 8개</strong><span>각 1회 사용 가능</span></div>
    <CodeRows codes={codes}/>
    <div className="recovery-actions">
      <button type="button" className="button" onClick={() => void copyCodes()}><ClipboardCopy size={17}/>{copied ? '복사됨' : '코드 복사'}</button>
      <button type="button" className="button" onClick={saveFile}><Download size={17}/>파일로 저장</button>
    </div>
    {copyError && <p role="alert" className="feedback error">클립보드 권한이 없어 복사하지 못했습니다. 파일로 저장하거나 직접 기록해 주세요.</p>}
    <p className="recovery-v2-safety">복구 코드와 비밀번호를 모두 분실하면 자동으로 계정을 복구할 수 없습니다.</p>
    <label className="recovery-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>복구 코드를 안전한 곳에 저장했습니다.</label>
    <button className="button primary recovery-next recovery-v2-main-action" disabled={!confirmed} onClick={() => navigate(destination, { replace: true })}>저장 확인 후 계속 <ArrowRight size={17} aria-hidden="true"/></button>
  </>
  if (initial) return <div className="auth-scene recovery-v2-scene">
    <AuthIntro/>
    <section className="card auth-form-panel recovery-auth-panel recovery-v2-issued">
      <div className="recovery-v2-eyebrow">계정 보호 · 2/2</div>
      <h1>복구 코드 보관</h1>
      <p className="recovery-v2-lead">발급된 복구 코드 8개를 안전한 장소에 저장하세요. 이 화면을 나가면 원본을 다시 확인할 수 없습니다.</p>
      <div className="recovery-panel">{content}</div>
    </section>
  </div>
  return <section className="page recovery-page recovery-v2-issued-page">
    <div className="section-head"><div><div className="recovery-v2-eyebrow">계정 보호</div><h1>복구 코드 보관</h1>
      <p className="muted">일회용 복구 코드 8개를 보관하세요. 화면을 나가면 원본은 다시 표시되지 않습니다.</p></div></div>
    <div className="card recovery-panel">{content}</div>
  </section>
}

function StatusGrid({ status }: { status: RecoveryStatus }) {
  return <div className="recovery-status-grid">{Array.from({ length: 8 }, (_, index) => {
    const code = Array.isArray(status.codes) ? status.codes.find(c => c.number === index + 1) : undefined
    const used = !!code?.used, notIssued = !status.issued
    return <div key={index} className={'recovery-status-code ' + (used ? 'used' : '')}>
      <span>코드 {String(index + 1).padStart(2, '0')}</span>
      <strong>{notIssued ? '미발급' : used ? '사용 완료' : '사용 가능'}</strong>
    </div>
  })}</div>
}

export function RecoveryManager({ embedded = false }: { embedded?: boolean } = {}) {
  const { account, ready, credentials } = useAccount()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [reissue, setReissue] = useState(false)
  const [issuedCodes, setIssuedCodes] = useState<string[]>([])
  const [confirmed, setConfirmed] = useState(false)
  useUnsaved(embedded && issuedCodes.length>0 && !confirmed,
    '새 복구 코드를 아직 저장하지 않았습니다. 지금 나가면 원본을 다시 확인할 수 없습니다. 나가시겠어요?')
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const status = useQuery({
    queryKey: ['account', 'recovery-status'],
    queryFn: () => accountApi.recoveryStatus(credentials!),
    enabled: ready && !!credentials,
  })
  const issue = useMutation({
    mutationFn: () => accountApi.issueRecovery(credentials!, password),
    onSuccess: value => {
      setPassword('')
      setReissue(false)
      void status.refetch()
      if (embedded) {
        setIssuedCodes(value.codes)
        setConfirmed(false)
        setCopied(false)
        setCopyError(false)
      } else {
        navigate('/account/recovery/issued', { state: { codes: value.codes, returnTo: '/account/recovery' } })
      }
    },
  })
  if (!account || !ready) return <section className="page narrow"><h1>계정 로그인이 필요합니다</h1><Link className="button" to="/login">로그인</Link></section>
  async function copyIssued() {
    try {
      await navigator.clipboard.writeText(issuedCodes.map((code, i) => String(i + 1).padStart(2, '0') + '. ' + code).join('\n'))
      setCopied(true)
      setCopyError(false)
    } catch { setCopyError(true) }
  }
  function saveIssued() {
    const blob = new Blob(['PartySync 복구 코드 (각 1회 사용)\n\n', ...issuedCodes.map((code, i) => String(i + 1).padStart(2, '0') + '. ' + code + '\n')], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'partysync-recovery-codes.txt'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const body = issuedCodes.length ? <>
    <p className="recovery-v2-lead">새 복구 코드 8개가 발급되었습니다. 이 화면을 나가면 원본은 다시 확인할 수 없습니다.</p><div className="recovery-v2-code-head"><strong>일회용 코드 8개</strong><span>각 1회 사용 가능</span></div>
    <CodeRows codes={issuedCodes}/>
    <div className="recovery-actions"><button className="button" type="button" onClick={() => void copyIssued()}><ClipboardCopy size={16}/>{copied ? '복사됨' : '코드 복사'}</button>
      <button className="button" type="button" onClick={saveIssued}><Download size={16}/>파일로 저장</button></div>
    {copyError && <p className="feedback error" role="alert">복사 권한이 없습니다. 직접 기록하거나 파일로 저장해 주세요.</p>}
    <p className="recovery-v2-safety">복구 코드와 비밀번호를 모두 분실하면 자동 복구할 수 없습니다.</p>
    <label className="recovery-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>복구 코드를 안전한 곳에 저장했습니다.</label>
    <button className="button primary recovery-next recovery-v2-main-action" disabled={!confirmed} onClick={() => { setIssuedCodes([]); void status.refetch() }}>저장 확인 후 계속 <ArrowRight size={17} aria-hidden="true"/></button>
  </> : status.isPending ? <Loading/> : status.error ? <Feedback error={status.error} retry={() => void status.refetch()}/> : status.data && <>
    <div className="recovery-balance-banner">
      <span>사용 가능한 코드</span>
      <strong>{status.data.available} <small>/ {status.data.total || 8}개</small></strong>
    </div>
    <div className="recovery-v2-progress" role="progressbar" aria-label="복구 코드 잔여 비율" aria-valuemin={0} aria-valuemax={status.data.total || 8} aria-valuenow={status.data.available}>
      <span style={{ width: Math.min(100, Math.max(0, status.data.available / (status.data.total || 8) * 100)) + '%' }}/>
    </div>
    {status.data.issued && status.data.available === 0 && <p role="alert" className="recovery-critical-warning"><AlertTriangle size={16}/>남은 복구 코드가 없습니다. 비밀번호를 분실하면 재설정할 수 없으니 새로 발급해 주세요.</p>}
    <div className="recovery-v2-usage-heading"><h3 className="recovery-list-label">코드 사용 현황</h3><span>사용 가능 {status.data.available} · 사용 완료 {status.data.issued ? Math.max(0, (status.data.total || 8) - status.data.available) : 0}</span></div>
    <StatusGrid status={status.data}/>
    <p className="recovery-v2-reissue-note">복구 코드 원본은 다시 조회할 수 없습니다. 새로 발급하면 기존에 보관 중인 코드가 모두 무효화됩니다.</p>
    <button className="button primary recovery-next recovery-v2-main-action" onClick={() => { issue.reset(); setReissue(true) }}><RefreshCcw size={17}/>{status.data.issued ? '새 복구 코드 발급' : '복구 코드 최초 발급'}</button>
  </>
  const modal = reissue && <ConfirmationDialog title="새 복구 코드 발급" busy={issue.isPending} onClose={() => { setReissue(false); setPassword('') }}>
    <p><strong>복구 코드 8개를 새로 발급할까요?</strong></p>
    <div className="recovery-critical-warning recovery-reissue-warning"><AlertTriangle size={18}/><p>재발급하면 기존에 가지고 있는 복구 코드 8개가 모두 무효화됩니다.</p></div>
    <p className="muted small-text">보안을 위해 현재 비밀번호를 다시 입력해 주세요.</p>
    <form onSubmit={event => { event.preventDefault(); if (password && !issue.isPending) issue.mutate() }}>
      <label>현재 비밀번호<input type="password" autoComplete="current-password" placeholder="현재 비밀번호" required value={password} onChange={event => setPassword(event.target.value)}/></label>
      {issue.error && <Feedback error={issue.error}/>}
      <div className="dialog-actions"><button type="button" className="button" disabled={issue.isPending} onClick={() => { setReissue(false); setPassword('') }}>취소</button>
        <button className="button primary" disabled={!password || issue.isPending}>{issue.isPending ? '발급 중…' : '새 코드 발급'}</button></div>
    </form>
  </ConfirmationDialog>
  if (embedded) return <aside id="recovery-account-panel" className="card account-recovery-aside recovery-v2-manager" aria-label="복구 코드 관리">
    <div className="recovery-embedded-header"><h2><KeyRound size={21}/>{issuedCodes.length ? '새 복구 코드 발급 완료' : '복구 코드 관리'}</h2>
      <p className="muted small-text">비밀번호 분실 시 사용할 일회용 복구 코드를 확인합니다.</p></div>
    <div className="recovery-panel recovery-embedded-content">{body}</div>
    {modal}
  </aside>
  return <section className="page recovery-page recovery-v2-manager"><div className="section-head"><div><h1><KeyRound size={27}/>복구 코드 관리</h1>
    <p className="muted">복구 코드 사용 현황을 확인하고 새 코드를 발급합니다.</p></div></div>
    <div className="card recovery-panel">{body}<Link className="board-text-link recovery-v2-bottom-link" to="/account">내 계정으로 돌아가기</Link></div>
    {modal}
  </section>
}

export function RecoveryReset() {
  const location = useLocation()
  const returnTo = accountReturnTo(new URLSearchParams(location.search).get('returnTo'))
  const loginPath = '/login?returnTo=' + encodeURIComponent(returnTo)
  const [loginId,setLoginId]=useState(''),[code,setCode]=useState(''),[password,setPassword]=useState(''),[confirm,setConfirm]=useState('')
  const [validation,setValidation]=useState(''),[lost,setLost]=useState(false)
  const reset=useMutation({mutationFn:()=>accountApi.resetRecovery(loginId,code.trim(),password)})
  function submit(event: FormEvent) {
    event.preventDefault()
    if(!/^[a-z0-9][a-z0-9_]{3,31}$/.test(loginId.trim().toLowerCase())) {setValidation('아이디를 확인해 주세요.');return}
    if(!codeFormat.test(code.trim())) {setValidation('복구 코드 형식을 확인해 주세요.');return}
    if(!validPassword(password)) {setValidation(passwordLengthMessage());return}
    if(password!==confirm) {setValidation('새 비밀번호 확인 값이 일치하지 않습니다.');return}
    setValidation('');reset.mutate()
  }
  return <div className="auth-scene recovery-v2-scene"><AuthIntro/><section className="card auth-form-panel recovery-v2-reset">
    <Link className="back-link" to={loginPath}>로그인으로 돌아가기</Link><div className="recovery-v2-eyebrow">계정 복구</div>
    <h1>비밀번호 재설정</h1>
    {reset.isSuccess?<div className="recovery-reset-done"><Check size={32}/><h2>비밀번호가 변경되었습니다</h2>
      <p>사용한 복구 코드는 폐기되었고, 모든 기기에서 다시 로그인해야 합니다.</p>
      <Link className="button primary" to={loginPath}>새 비밀번호로 로그인</Link></div>:
    lost?<div className="recovery-reset-done"><AlertTriangle size={28}/><h2>복구 코드가 없다면</h2>
      <p>현재 로그인된 기기가 있다면 내 계정에서 새 코드를 발급받으세요. 로그인된 기기도 없고 코드를 모두 잃어버렸다면 안전한 계정 소유권 확인이 어려워 자동 복구할 수 없습니다.</p>
      <button className="button" onClick={()=>setLost(false)}>재설정 화면으로 돌아가기</button></div>:
    <form className="recovery-reset-form" onSubmit={submit}>
      <p className="recovery-v2-lead">보관해 둔 복구 코드 1개로 새 비밀번호를 설정하세요.</p>
      <label>로그인 ID<input placeholder="아이디를 입력하세요" autoComplete="username" value={loginId} maxLength={32} required disabled={reset.isPending} onChange={e=>setLoginId(e.target.value)}/></label>
      <label>미사용 복구 코드<input autoComplete="off" spellCheck={false} value={code} required disabled={reset.isPending} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" onChange={e=>setCode(e.target.value.toUpperCase())}/></label>
      <label>새 비밀번호<input placeholder="6자 이상" type="password" autoComplete="new-password" value={password} minLength={6} required disabled={reset.isPending} onChange={e=>setPassword(e.target.value)}/></label>
      <label>새 비밀번호 확인<input placeholder="새 비밀번호 다시 입력" type="password" autoComplete="new-password" value={confirm} required disabled={reset.isPending} onChange={e=>setConfirm(e.target.value)}/></label>
      <p className="recovery-v2-notice">비밀번호는 6자 이상, UTF-8 72바이트 이하입니다. 서비스 관리자는 12자 이상이어야 합니다. 사용한 복구 코드는 재사용할 수 없습니다.</p>
      {validation&&<p role="alert" className="feedback error">{validation}</p>}
      {reset.error&&<Feedback error={reset.error}/>}
      <button className="button primary recovery-v2-main-action" disabled={reset.isPending}>{reset.isPending?'재설정 중…':'비밀번호 재설정'} <ArrowRight size={17} aria-hidden="true"/></button>
      <button type="button" className="board-text-link recovery-help" onClick={()=>setLost(true)}>복구 코드가 없나요?</button>
    </form>}
  </section></div>
}
