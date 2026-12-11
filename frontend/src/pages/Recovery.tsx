import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useUnsaved } from '../hooks/useUnsaved'
import { useMutation, useQuery } from '@tanstack/react-query'
import { AlertTriangle, Check, ClipboardCopy, Download, KeyRound, RefreshCcw } from 'lucide-react'
import { accountApi, type RecoveryStatus } from '../api/account'
import { useAccount } from '../features/account/AccountAuth'
import { AuthIntro } from '../features/account/AuthIntro'
import { validPassword } from '../utils/accountInput'
import { accountReturnTo } from '../utils/accountNavigation'
import { Feedback, Loading } from '../components/Feedback'
import { ConfirmationDialog } from '../components/ConfirmationDialog'
import '../features/account/auth.css'
import './recovery.css'

type IssuedState = { codes: string[]; returnTo?: string; initial?: boolean } | null
const codeFormat = /^([0-9A-Fa-f]{4}-){7}[0-9A-Fa-f]{4}$/

function CodeRows({ codes }: { codes: string[] }) {
  return <ol className="recovery-code-grid" aria-label="이번에 발급한 복구 코드">
    {codes.map((code, index) => <li key={index}><span>{String(index + 1).padStart(2,'0')}</span><code>{code}</code></li>)}
  </ol>
}

/** Codes never enter localStorage/sessionStorage and the route history state is cleared on entry. */
/** Registration is complete; the already issued secret is only handed to its one-time display. */
export function SignupComplete() {
  const location = useLocation(), navigate = useNavigate()
  const [issued] = useState(() => {
    const state = location.state as IssuedState
    return Array.isArray(state?.codes) && state.codes.length === 8 ? [...state.codes] : []
  })
  const [destination] = useState(() => (location.state as IssuedState)?.returnTo || '/account')
  const [fromRegistration] = useState(() => (location.state as IssuedState)?.initial === true)
  // We intentionally clear history state only once; the codes remain in component memory.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { navigate(location.pathname, { replace: true, state: null }) }, [])
  if (!fromRegistration) return <section className="page narrow"><h1>회원가입 완료 화면이 종료되었습니다</h1>
    <p className="muted">이미 가입한 계정이라면 내 계정의 복구 코드 관리에서 상태를 확인할 수 있습니다.</p>
    <Link className="button primary" to="/account">내 계정으로 이동</Link></section>
  return <div className="auth-scene"><AuthIntro/><section className="card auth-form-panel">
    <div className="eyebrow">계정 보호 설정하기</div>
    <h1>계정 보호 설정</h1>
    <div className="recovery-reset-done recovery-signup-success"><span className="recovery-signup-check"><Check size={32}/></span><h2>회원가입이 완료되었습니다</h2>
      <p>비밀번호를 잊었을 때 사용할 복구 코드를 확인하고 안전한 곳에 보관해 주세요.</p></div>
    <div className="recovery-notice"><p>복구 코드는 발급 시 한 번만 확인할 수 있습니다. 코드를 분실하면 계정에 로그인한 상태에서 재발급할 수 있습니다.</p></div>
    <button type="button" className="button primary recovery-next" onClick={() => navigate(issued.length ? '/account/recovery/issued' : '/account/recovery', { replace: true, state: issued.length ? { codes:issued, returnTo:destination, initial:true } : null })}>
      복구 코드 발급하기
    </button>
  </section></div>
}

export function RecoveryIssued() {
  const location = useLocation(), navigate = useNavigate()
  const [codes] = useState<string[]>(() => {
    const state = location.state as IssuedState
    return Array.isArray(state?.codes) && state!.codes.length === 8 ? [...state!.codes] : []
  })
  const [destination] = useState(() => (location.state as IssuedState)?.returnTo || '/account')
  const [initial] = useState(() => (location.state as IssuedState)?.initial === true)
  const [confirmed,setConfirmed] = useState(false), [copied,setCopied] = useState(false)
  useUnsaved(codes.length>0 && !confirmed,
    '복구 코드를 아직 저장하지 않았습니다. 지금 나가면 원본을 다시 확인할 수 없습니다. 나가시겠어요?')
  const [copyError,setCopyError] = useState(false)
  // Clears sensitive codes from browser history; local component state remains until leaving.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { navigate(location.pathname, { replace:true, state:null }) }, [])
  async function copyCodes() {
    try {
      await navigator.clipboard.writeText(codes.map((code,i) => String(i+1).padStart(2,'0')+'. '+code).join('\n'))
      setCopied(true);setCopyError(false)
    } catch { setCopyError(true) }
  }
  function saveFile() {
    const blob = new Blob(['PartySync 복구 코드 (각 1회 사용)\n\n',...codes.map((code,i) => String(i+1).padStart(2,'0')+'. '+code+'\n')],{type:'text/plain;charset=utf-8'})
    const url = URL.createObjectURL(blob)
    const link=document.createElement('a');link.href=url;link.download='partysync-recovery-codes.txt';link.click()
    window.setTimeout(()=>URL.revokeObjectURL(url),1000)
  }
  if (!codes.length) return <section className="page narrow"><h1>복구 코드 표시가 종료되었습니다</h1>
    <p className="muted">코드 원본은 다시 조회할 수 없습니다. 로그인 상태라면 복구 코드 관리에서 새로 발급할 수 있습니다.</p>
    <Link className="button primary" to="/account/recovery">복구 코드 관리</Link></section>
  const content = <>
    <div className="recovery-notice"><AlertTriangle size={22}/><div><strong>이 화면에서만 원본 복구 코드를 확인할 수 있습니다.</strong>
      <p>이메일·전화번호를 수집하지 않습니다. 복구 코드 8개를 안전한 곳에 보관해 주세요. 각각 한 번만 사용할 수 있습니다.</p></div></div>
    <CodeRows codes={codes}/>
    <p className="recovery-critical-warning"><AlertTriangle size={16}/>복구 코드와 비밀번호를 모두 잃어버리면 자동으로 계정을 복구할 수 없습니다.</p>
    <label className="recovery-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>복구 코드를 안전한 곳에 저장했습니다.</label>
    <div className="recovery-actions"><button className="button" onClick={() => void copyCodes()}><ClipboardCopy size={17}/>{copied ? '복사됨' : '코드 복사'}</button>
      <button className="button" onClick={saveFile}><Download size={17}/>파일로 저장</button></div>
    {copyError && <p role="alert" className="feedback error">클립보드 권한이 없어 복사하지 못했습니다. 파일로 저장하거나 직접 기록해 주세요.</p>}
    <button className="button primary recovery-next" disabled={!confirmed} onClick={() => navigate(destination, { replace:true })}>확인했어요</button>
  </>
  if (initial) return <div className="auth-scene"><AuthIntro/><section className="card auth-form-panel recovery-auth-panel">
    <div className="eyebrow">계정 보안 설정</div>
    <h1><KeyRound size={24}/>복구 코드 발급</h1>
    <p className="muted small-text">회원가입 후 사용할 일회용 복구 코드를 안전하게 보관해 주세요.</p>
    <div className="recovery-panel">{content}</div>
  </section></div>
  return <section className="page recovery-page">
    <div className="section-head"><div><h1><KeyRound size={27}/>복구 코드 발급</h1>
      <p className="muted">비밀번호를 잊었을 때 사용하는 일회용 복구 코드입니다.</p></div></div>
    <div className="card recovery-panel">{content}</div>
  </section>
}

function StatusGrid({status}:{status: RecoveryStatus}) {
  return <div className="recovery-status-grid">{Array.from({length:8},(_,index)=>{
    const code=Array.isArray(status.codes) ? status.codes.find(c=>c.number===index+1) : undefined
    const used=!!code?.used,notIssued=!status.issued
    return <div key={index} className={'recovery-status-code '+(used?'used':'')}>
      <span>코드 {String(index+1).padStart(2,'0')}</span><strong>{notIssued?'미발급':used?'사용 완료':'사용 가능'}</strong>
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
    <div className="recovery-notice"><AlertTriangle size={20}/><p>새 복구 코드 8개가 발급되었습니다. 이 화면을 벗어나면 원본은 다시 확인할 수 없습니다.</p></div>
    <CodeRows codes={issuedCodes}/>
    <p className="recovery-critical-warning"><AlertTriangle size={16}/>복구 코드를 잃어버리면 다시 확인할 수 없으며, 비밀번호까지 분실하면 자동 복구할 수 없습니다.</p>
    <label className="recovery-confirm"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>복구 코드를 안전한 곳에 저장했습니다.</label>
    <div className="recovery-actions"><button className="button" type="button" onClick={() => void copyIssued()}><ClipboardCopy size={16}/>{copied ? '복사됨' : '코드 복사'}</button>
      <button className="button" type="button" onClick={saveIssued}><Download size={16}/>파일로 저장</button></div>
    {copyError && <p className="feedback error" role="alert">복사 권한이 없습니다. 직접 기록하거나 파일로 저장해 주세요.</p>}
    <button className="button primary recovery-next" disabled={!confirmed} onClick={() => { setIssuedCodes([]); void status.refetch() }}>확인했어요</button>
  </> : status.isPending ? <Loading/> : status.error ? <Feedback error={status.error} retry={() => void status.refetch()}/> : status.data && <>
    <div className="recovery-balance-banner"><span>남은 복구 코드</span><strong>{status.data.available}/{status.data.total || 8}개</strong><span className="recovery-balance-badge">{status.data.issued ? '재발급 가능' : '미발급'}</span></div>
    {status.data.issued && status.data.available === 0 && <p role="alert" className="recovery-critical-warning"><AlertTriangle size={16}/>남은 복구 코드가 없습니다. 비밀번호를 분실하면 재설정할 수 없으니 새로 발급해 주세요.</p>}
    <h3 className="recovery-list-label">코드 사용 현황</h3>
    <StatusGrid status={status.data}/>
    <p className="muted small-text">발급된 코드의 원본은 다시 조회할 수 없습니다.</p>
    <p className="muted small-text">재발급하면 기존에 사용하지 않은 코드도 모두 무효화됩니다.</p>
    <button className="button primary recovery-next" onClick={() => { issue.reset(); setReissue(true) }}><RefreshCcw size={17}/>{status.data.issued ? '새 복구 코드 발급' : '복구 코드 최초 발급'}</button>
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
  if (embedded) return <aside id="recovery-account-panel" className="card account-recovery-aside" aria-label="복구 코드 관리">
    <div className="recovery-embedded-header"><h2><KeyRound size={21}/>{issuedCodes.length ? '새 복구 코드 발급 완료' : '복구 코드 관리'}</h2>
      <p className="muted small-text">비밀번호 분실 시 사용할 일회용 복구 코드를 확인합니다.</p></div>
    <div className="recovery-panel recovery-embedded-content">{body}</div>
    {modal}
  </aside>
  return <section className="page recovery-page"><div className="section-head"><div><h1><KeyRound size={27}/>복구 코드 관리</h1>
    <p className="muted">복구 코드 사용 현황을 확인하고 새 코드를 발급합니다.</p></div></div>
    <div className="card recovery-panel">{body}<Link className="board-text-link" to="/account">내 계정으로 돌아가기</Link></div>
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
    if(!validPassword(password)||password!==confirm) {setValidation('새 비밀번호의 길이와 비밀번호 확인 입력을 확인해 주세요.');return}
    setValidation('');reset.mutate()
  }
  return <div className="auth-scene"><AuthIntro/><section className="card auth-form-panel">
    <Link className="back-link" to={loginPath}>로그인으로 돌아가기</Link><div className="eyebrow">계정으로 시작하기</div>
    <h1>비밀번호 재설정</h1>
    {reset.isSuccess?<div className="recovery-reset-done"><Check size={32}/><h2>비밀번호가 변경되었습니다</h2>
      <p>사용한 복구 코드는 폐기되었고, 모든 기기에서 다시 로그인해야 합니다.</p>
      <Link className="button primary" to={loginPath}>새 비밀번호로 로그인</Link></div>:
    lost?<div className="recovery-reset-done"><AlertTriangle size={28}/><h2>복구 코드가 없다면</h2>
      <p>현재 로그인된 기기가 있다면 내 계정에서 새 코드를 발급받으세요. 로그인된 기기도 없고 코드를 모두 잃어버렸다면 안전한 계정 소유권 확인이 어려워 자동 복구할 수 없습니다.</p>
      <button className="button" onClick={()=>setLost(false)}>재설정 화면으로 돌아가기</button></div>:
    <form className="recovery-reset-form" onSubmit={submit}>
      <p className="muted">이메일·전화번호 없이 보관해 둔 복구 코드로 새 비밀번호를 설정합니다.</p>
      <label>로그인 ID<input autoComplete="username" value={loginId} maxLength={32} required disabled={reset.isPending} onChange={e=>setLoginId(e.target.value)}/></label>
      <label>미사용 복구 코드<input autoComplete="off" spellCheck={false} value={code} required disabled={reset.isPending} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" onChange={e=>setCode(e.target.value.toUpperCase())}/></label>
      <label>새 비밀번호<input type="password" autoComplete="new-password" value={password} minLength={12} required disabled={reset.isPending} onChange={e=>setPassword(e.target.value)}/></label>
      <label>새 비밀번호 확인<input type="password" autoComplete="new-password" value={confirm} required disabled={reset.isPending} onChange={e=>setConfirm(e.target.value)}/></label>
      <p className="muted small-text">비밀번호는 12자 이상, UTF-8 72바이트 이하입니다. 복구 코드 1개는 단 한 번만 사용할 수 있습니다.</p>
      {validation&&<p role="alert" className="feedback error">{validation}</p>}
      {reset.error&&<Feedback error={reset.error}/>}
      <button className="button primary" disabled={reset.isPending}>{reset.isPending?'재설정 중…':'비밀번호 재설정'}</button>
      <button type="button" className="board-text-link recovery-help" onClick={()=>setLost(true)}>복구 코드가 없나요?</button>
    </form>}
  </section></div>
}
