import { passwordLengthMessage, validPassword } from '../utils/accountInput'
import { useEffect, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useLocation } from 'react-router-dom'
import { PolicyModalLink } from './ServicePages'
import { ArrowLeft, ArrowRight, Link2, ShieldCheck } from 'lucide-react'
import { PartyEmptyState } from '../components/PartyEmptyState'
import { useMutation, useQuery } from '@tanstack/react-query'
import { api, ApiError } from '../api/client'
import { Feedback, Loading } from '../components/Feedback'
import { useAuth } from '../features/member/Auth'
import { inviteHash } from '../features/member/storage'
import { normalizeInvite } from '../utils/invite'
import type { Membership } from '../types/api'
import { useAccount } from '../features/account/AccountAuth'
import { accountApi } from '../api/account'
import { AuthIntro } from '../features/account/AuthIntro'
import { invitationReturnTo } from '../utils/accountNavigation'
import { InstallHint } from '../components/InstallHint'
import '../features/account/auth.css'
import './servicePages.css'
import './joinEnhancements.css'
import './partyEntryV2.css'

export function GroupForm({ mode }: { mode: 'create' | 'join' }) {
  const creating = mode === 'create'
  const { inviteCode } = useParams()
  const location = useLocation()
  const [name, setName] = useState(''),
    [nickname, setNickname] = useState(() => (new URLSearchParams(location.search).get('nickname') || '').slice(0, 50)),
    [description, setDescription] = useState('')
  const [code, setCode] = useState(inviteCode || ''),
    [validation, setValidation] = useState('')
  const [guestMode, setGuestMode] = useState(false)
  const [kakaoDismissed,setKakaoDismissed] = useState(false)
  const [ageConfirmed,setAgeConfirmed]=useState(false),[termsAgreed,setTermsAgreed]=useState(false)
  const [loginId, setLoginId] = useState(''), [password, setPassword] = useState('')
  const [unsaved, setUnsaved] = useState<{ data: Membership; code?: string; accountUserId?: number } | null>(null)
  const [storageError, setStorageError] = useState(false)
  const { remember, sessions } = useAuth()
  const account = useAccount()
  const navigate = useNavigate()
  const preview = useMutation({ mutationFn: async (invitation: string) => ({ ...await api.previewInvite(invitation), code: invitation }) })
  const [existing, setExisting] = useState<number | null>(null)
  /** 보관된 토큰으로 기존 참여 여부를 확인한다. */
  async function findStored(normalized: string) {
    const hash = await inviteHash(normalized)
    const candidates = sessions.filter(s => s.inviteHash === hash || !s.inviteHash)
    for (const stored of candidates) {
      try {
        if (stored.inviteHash === hash) { await api.me(stored); return stored.groupId }
        // 초대 해시가 없는 예전 참여 정보는 서버에서 해당 그룹의 초대인지 확인한다.
        if ((await api.checkInvite(stored, normalized)).matches) return stored.groupId
      } catch (error) { if (!(error instanceof ApiError && error.status === 401)) throw error }
    }
    return null
  }
  useEffect(() => {
    if (inviteCode !== undefined) setCode(inviteCode)
  }, [inviteCode])
  useEffect(() => {
    let active = true
    setExisting(null)
    let normalized = ''
    try {
      normalized = normalizeInvite(code)
    } catch {
      /* 입력 중인 링크는 아직 유효하지 않을 수 있습니다. */
    }
    if (!creating && normalized)
      void inviteHash(normalized).then((hash) => {
        if (active) setExisting(sessions.find((s) => s.inviteHash === hash)?.groupId || null)
      })
    return () => {
      active = false
    }
  }, [creating, code, sessions])
  async function finish(data: Membership, invitation?: string, accountUserId?: number) {
    // 발급 성공 후 저장 실패한 경우 재가입 대신 같은 응답의 토큰 저장을 다시 시도합니다.
    setUnsaved({ data, code: invitation, accountUserId })
    try {
      await remember(data, invitation, accountUserId)
      if (accountUserId === undefined && (creating || !guestMode) && account.ready && account.credentials) {
        try {
          const linked = await accountApi.claim(account.credentials, data.memberAccessToken)
          await remember(linked, invitation, account.account!.user.userId)
        } catch {
          // 먼저 비회원 토큰을 저장했으므로 연결 실패 시에도 가입 정보를 잃지 않는다.
          navigate('/account/groups?linkFailed=1', { replace: true })
          return
        }
      }
      navigate(`/groups/${data.group.groupId}`, { replace: true })
    } catch {
      setStorageError(true)
    }
  }
  const mutation = useMutation({
    mutationFn: async () => {
      if (!creating) {
        const stored = await findStored(normalizeInvite(code))
        if (stored) { navigate(`/groups/${stored}`, { replace: true }); return }
      }
      if (!creating && !guestMode && account.ready && account.credentials) {
        const membership = await accountApi.join(account.credentials, normalizeInvite(code), nickname.trim())
        await finish(membership, normalizeInvite(code), account.account!.user.userId)
        return
      }
      if (!creating && !guestMode) {
        const registered = await accountApi.login(loginId, password, false)
        account.accept(registered)
        setPassword('')
        const membership = await accountApi.join({ account: true, token: registered.accountAccessToken }, normalizeInvite(code), nickname.trim())
        await finish(membership, normalizeInvite(code), registered.user.userId)
        return
      }
      const data = await (creating
        ? api.create({
            name: name.trim(),
            description: description.trim(),
            ownerNickname: nickname.trim(),
          },account.credentials!)
        : api.join({ inviteCode: normalizeInvite(code), nickname: nickname.trim(),ageConfirmed,termsAgreed },account.credentials))
      // 발급 응답은 인증 모듈에 전달하고 Mutation 캐시에 토큰 원문을 남기지 않습니다.
      await finish(data, creating ? data.inviteCode : normalizeInvite(code),creating ? account.account!.user.userId : undefined)
    },
  })
  // 기존 참여 정보를 먼저 복원하고, 가입 처리 도중에는 복원 요청을 겹치지 않는다.
  const resume = useQuery({
    queryKey: ['invite-resume', code, account.account?.revision],
    enabled: !creating && !!inviteCode && !mutation.isPending && !unsaved && !account.restoring && (!account.account || account.ready), retry: false,
    queryFn: async () => {
      const normalized = normalizeInvite(code)
      const stored = await findStored(normalized)
      if (stored) return stored
      if (account.credentials && account.ready) {
        try {
          const membership = await accountApi.resumeInvite(account.credentials, normalized)
          await remember(membership, normalized, account.account!.user.userId)
          return membership.group.groupId
        } catch (error) { if (!(error instanceof ApiError && error.status === 404)) throw error }
      }
      return null
    },
  })
  useEffect(() => { if (resume.data) navigate(`/groups/${resume.data}`, { replace: true }) }, [resume.data, navigate])
  function submit(event: FormEvent) {
    event.preventDefault()
    if (!nickname.trim() || (creating && !name.trim()) || (!creating && !code.trim())) {
      setValidation('필수 항목을 입력해 주세요. 공백만 사용할 수 없습니다.')
      return
    }
    if (!creating) {
      try {
        normalizeInvite(code)
      } catch (error) {
        setValidation((error as Error).message)
        return
      }
    }
    if(!creating && guestMode && (!ageConfirmed||!termsAgreed)){setValidation('만 14세 이상 확인과 이용약관 동의가 필요합니다.');return}
    if (resume.data) {
      navigate(`/groups/${resume.data}`)
      return
    }
    if (!creating && !guestMode && !account.ready) {
      if (!/^[a-z0-9][a-z0-9_]{3,31}$/.test(loginId.trim().toLowerCase())) {
        setValidation('아이디 형식을 확인해 주세요.')
        return
      }
      if (!validPassword(password)) {
        setValidation(passwordLengthMessage())
        return
      }
    }
    setValidation('')
    if (!mutation.isPending) mutation.mutate()
  }
  if (creating && !account.restoring && !account.ready) return <PartyEmptyState kind="create" />

  return (
    <div className={'auth-scene join-scene party-entry-v2' + (creating ? ' create-scene' : '')}>
      <AuthIntro joining={!creating} />
      <section className="card narrow page party-entry-panel">
        <Link to="/" className="back-link"><ArrowLeft size={16} />처음으로 돌아가기</Link>
        <header className="party-entry-title">
          <span className="page-icon" aria-hidden="true">{creating ? <ShieldCheck size={24} /> : <Link2 size={24} />}</span>
          <div>
            <span className="eyebrow">{creating ? 'CREATE YOUR PARTY' : 'JOIN A PARTY'}</span>
            <h1>{creating ? '파티 만들기' : '파티 가입'}</h1>
          </div>
        </header>
        <p className="party-entry-subtitle">
          {creating
            ? '파티 정보를 입력하고 친구들과 함께할 공간을 만들어 보세요.'
            : '초대 정보를 확인하고 원하는 방식으로 파티에 참여하세요.'}
        </p>
        {!creating && /KAKAOTALK/i.test(navigator.userAgent) && !kakaoDismissed && (
          <div className="kakao-invite-guidance">
            <InstallHint path={location.pathname} returnTo={new URLSearchParams(location.search).get('returnTo')} />
            <button type="button" className="kakao-invite-continue" onClick={() => setKakaoDismissed(true)}>이 브라우저에서 계속 참여하기</button>
          </div>
        )}
        {!creating && !!inviteCode && (account.restoring || (account.account && !account.ready && !account.error) || resume.isFetching) ? <Loading /> :
         !creating && (resume.error || account.error) ?
          <Feedback error={resume.error || account.error} retry={() => { account.retry(); void resume.refetch() }} /> :
          <form className="party-entry-form" onSubmit={submit}>
            {creating ? (
              <>
                <div className="party-entry-step"><span aria-hidden="true">01</span><h2>파티 정보</h2></div>
                <label className="party-entry-field"><span className="party-entry-field-title">파티 이름 <span className="required" aria-hidden="true">*</span></span>
                  <input autoFocus required maxLength={100} value={name} onChange={e => setName(e.target.value)}
                    placeholder="예: 금요일 저녁 레이드" />
                </label>
                <label className="party-entry-field"><span className="party-entry-field-title">파티 소개 <span className="muted">선택</span></span>
                  <textarea rows={2} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)}
                    placeholder="주로 하는 게임이나 파티 성격을 알려주세요." />
                </label>
                <div className="party-entry-step party-entry-step-spaced"><span aria-hidden="true">02</span><h2>파티장 정보</h2></div>
                <label className="party-entry-field"><span className="party-entry-field-title">내 닉네임 <span className="required" aria-hidden="true">*</span></span>
                  <input aria-label="내 닉네임" aria-describedby="party-entry-nickname-limit" required maxLength={50} value={nickname} onChange={e => setNickname(e.target.value)}
                    autoComplete="nickname" placeholder="파티에서 사용할 이름" />
                  <small id="party-entry-nickname-limit">최대 50자입니다. 일부 이모지는 2자로 계산합니다.</small>
                </label>
              </>
            ) : (
              <>
                <div className="party-entry-step"><span aria-hidden="true">01</span><h2>초대 정보</h2></div>
                <div className="party-entry-code">
                  <label htmlFor="party-entry-invite">초대 코드 또는 링크 <span className="required" aria-hidden="true">*</span></label>
                  <div className="party-entry-code-row">
                    <input id="party-entry-invite" aria-label="초대 코드 또는 초대 링크" required maxLength={2048} value={code} onChange={e => setCode(e.target.value)}
                      autoComplete="off" spellCheck={false} readOnly={!!inviteCode}
                      placeholder="초대 코드 또는 링크를 입력하세요." />
                    <button type="button" className="button party-entry-preview" disabled={preview.isPending || mutation.isPending}
                      onClick={() => { try { const invitation = normalizeInvite(code); setValidation(''); preview.mutate(invitation) } catch (error) { setValidation((error as Error).message) } }}>
                      {preview.isPending ? '확인 중…' : '파티 확인'}
                    </button>
                  </div>
                  {preview.data && (() => { try { return preview.data.code === normalizeInvite(code) } catch { return false } })() &&
                    <div className="party-entry-confirmed" role="status"><span aria-hidden="true">✓</span><div><strong>{preview.data.name}</strong><small>초대받은 파티가 확인되었습니다.</small></div></div>}
                  {preview.error && <Feedback error={preview.error} />}
                </div>
                <div className="party-entry-step party-entry-step-spaced"><span aria-hidden="true">02</span><h2>참여 방식</h2></div>
                <div className="party-entry-method" role="group" aria-label="참여 방식 선택">
                  <button type="button" aria-pressed={!guestMode} disabled={mutation.isPending || !!unsaved}
                    onClick={() => { setGuestMode(false); setPassword(''); setValidation(''); mutation.reset() }}>회원</button>
                  <button type="button" aria-pressed={guestMode} disabled={mutation.isPending || !!unsaved}
                    onClick={() => { setGuestMode(true); setPassword(''); setValidation(''); mutation.reset() }}>비회원</button>
                </div>
                <label className="party-entry-field"><span className="party-entry-field-title">내 닉네임 <span className="required" aria-hidden="true">*</span></span>
                  <input aria-label="내 닉네임" aria-describedby="party-entry-nickname-limit" required maxLength={50} value={nickname} onChange={e => setNickname(e.target.value)}
                    autoComplete="nickname" placeholder="파티원에게 표시할 이름" />
                  <small id="party-entry-nickname-limit">최대 50자입니다. 일부 이모지는 2자로 계산합니다.</small>
                </label>
                {!guestMode && !account.ready && (
                  <>
                    <div className="party-entry-step party-entry-step-spaced"><span aria-hidden="true">03</span><h2>계정 로그인</h2></div>
                    <label className="party-entry-field"><span className="party-entry-field-title">로그인 ID <span className="required" aria-hidden="true">*</span></span>
                      <input aria-label="로그인 ID" required minLength={4} maxLength={32} autoComplete="username" value={loginId}
                        disabled={mutation.isPending} onChange={e => setLoginId(e.target.value)}
                        placeholder="아이디 (영문 소문자·숫자·밑줄)" />
                      <small>4~32자 · 첫 글자는 영문 또는 숫자</small>
                    </label>
                    <label className="party-entry-field"><span className="party-entry-field-title">비밀번호 <span className="required" aria-hidden="true">*</span></span>
                      <input aria-label="비밀번호" type="password" required minLength={6} maxLength={72} autoComplete="current-password"
                        value={password} disabled={mutation.isPending} onChange={e => setPassword(e.target.value)}
                        placeholder="비밀번호 입력" />
                      <small>6자 이상 · UTF-8 72바이트 이하</small>
                    </label>
                  </>
                )}
                {!guestMode && account.ready && <p className="party-entry-account-note">로그인한 계정에 이 파티가 연결됩니다. 다음에도 같은 계정으로 입장할 수 있습니다.</p>}
                {guestMode && (
                  <>
                    <div className="party-entry-step party-entry-step-spaced"><span aria-hidden="true">03</span><h2>비회원 참여 확인</h2></div>
                    <div className="policy-acceptance party-entry-policy">
                      <label><input type="checkbox" checked={ageConfirmed} onChange={e => setAgeConfirmed(e.target.checked)} />만 14세 이상입니다. (필수)</label>
                      <label><input type="checkbox" checked={termsAgreed} onChange={e => setTermsAgreed(e.target.checked)} /><span><PolicyModalLink kind="terms">서비스 이용약관</PolicyModalLink>에 동의합니다. (필수)</span></label>
                      <p>비회원 정보 처리는 <PolicyModalLink kind="privacy">개인정보 처리방침</PolicyModalLink>을 확인해 주세요.</p>
                    </div>
                    <p className="party-entry-guest-note" role="note">비회원은 일회용 사용자로 참여 정보가 이 브라우저에 저장됩니다. 데이터 삭제·기기 변경 시 다시 파티에 들어오지 못할 수 있습니다.</p>
                  </>
                )}
              </>
            )}
            {validation && <p className="feedback error" role="alert">{validation}</p>}
            {mutation.error instanceof ApiError && mutation.error.status === 401 && !account.ready && !guestMode
              ? <p role="alert" className="feedback error">아이디 또는 비밀번호를 확인해 주세요.</p>
              : mutation.error && <Feedback error={mutation.error} />}
            {storageError && <div role="alert" className="feedback error">참여는 완료되었지만 브라우저 저장이 차단되었습니다. 저장을 허용한 후 아래 버튼을 눌러 주세요. 페이지를 닫으면 인증 정보를 잃습니다.</div>}
            {existing && <div className="feedback success">이미 이 브라우저에서 참여한 파티예요. <Link to={'/groups/' + existing}>파티로 이동</Link></div>}
            {unsaved && storageError ? (
              <button type="button" className="button primary full party-entry-submit"
                onClick={() => void finish(unsaved.data, unsaved.code, unsaved.accountUserId)}>참여 정보 저장 다시 시도</button>
            ) : (
              <button type="submit" className="button primary full party-entry-submit"
                disabled={mutation.isPending || !!unsaved || account.restoring || (!!account.account && !account.ready)}>
                <span>{mutation.isPending ? '처리 중…' : creating ? '파티 만들기' : existing ? '참여한 파티로 이동' :
                  !account.ready && !guestMode ? '로그인하고 파티 참여하기' :
                  guestMode ? '비회원으로 파티 참여하기' : '파티 참여하기'}</span>
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            )}
            {creating && <p className="party-entry-quiet">회원 계정으로 생성되며, 파티 설정에서 정보를 수정할 수 있습니다.</p>}
          </form>
        }
        {!creating && !account.ready && !guestMode && (
          <p className="join-account-link party-entry-signup">계정이 없다면{' '}
            <Link to={(() => { try { return '/register?returnTo=' + encodeURIComponent(invitationReturnTo(code, nickname)) } catch { return '/register?returnTo=%2Fjoin' } })()}
              onClick={event => { try { invitationReturnTo(code, nickname) } catch { event.preventDefault(); setValidation('회원가입 전에 올바른 초대 코드 또는 링크를 입력해 주세요.') } }}>회원가입하기</Link>
          </p>
        )}
        {!creating && (
          <nav className="party-entry-utility" aria-label="파티 참여 전 정책 확인">
            <PolicyModalLink kind="terms">이용약관</PolicyModalLink>
            <PolicyModalLink kind="privacy">개인정보 처리방침</PolicyModalLink>
            {!account.ready && <Link to={(() => { try { return '/login?returnTo=' + encodeURIComponent(invitationReturnTo(code, nickname)) } catch { return '/login?returnTo=%2Fjoin' } })()}>기존 파티로 로그인</Link>}
          </nav>
        )}
        <p className="security-note party-entry-security"><ShieldCheck size={16} aria-hidden="true" />
          {creating ? '파티 생성은 회원만 가능합니다. 참여 정보는 이 브라우저에 보관됩니다.' :
            '공용 기기에서는 참여 정보 보관에 주의해 주세요. 다른 브라우저에서 복구하려면 계정 연결이 필요할 수 있습니다.'}
        </p>
      </section>
    </div>
  )
}
