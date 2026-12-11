import { ArrowLeft, ArrowRight, Home, SearchX, ShieldCheck, UserRoundPlus, UsersRound } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import './partyEmptyState.css'

/** Shared empty-state language for missing pages and member-only party creation. */
export function PartyEmptyState({ kind }: { kind: 'create' | 'not-found' }) {
  const creating = kind === 'create'
  const navigate = useNavigate()
  function back() {
    // On direct entry, avoid sending users to an unrelated external site.
    if (window.history.length > 1 && window.history.state?.idx > 0) navigate(-1)
    else navigate('/')
  }
  return <section className="party-empty-layout" aria-labelledby="party-empty-title">
    <div className={'party-empty-card' + (creating ? ' party-empty-guard' : ' party-empty-404')}>
      {!creating && <span className="party-empty-kicker">PAGE NOT FOUND · 404</span>}
      <div className="party-empty-illustration" aria-hidden="true">
        <span className="party-empty-illustration-halo"/>
        {creating ? <UsersRound size={48}/> : <SearchX size={48}/>}
        <span className="party-empty-decoration party-empty-decoration-top"/>
        <span className="party-empty-decoration party-empty-decoration-bottom"/>
      </div>
      {creating && <span className="party-empty-chip"><ShieldCheck size={13} aria-hidden="true"/>회원 전용 기능</span>}
      <h1 id="party-empty-title">{creating ? '파티를 만들려면 로그인이 필요합니다' : '페이지를 찾을 수 없습니다'}</h1>
      <p className="party-empty-description">{creating
        ? '파티 생성과 파티장 권한은 회원에게 제공됩니다. 로그인 후 파티를 만들고 친구를 초대하세요.'
        : '주소가 잘못되었거나 페이지가 이동했을 수 있습니다. 초대 링크라면 주소를 확인해 주세요.'}</p>
      {creating ? (
        <>
          <div className="party-empty-actions party-empty-actions-single">
            <Link className="button primary party-empty-action" to="/login?returnTo=%2Fgroups%2Fnew">
              로그인하고 파티 만들기 <ArrowRight size={18} aria-hidden="true"/>
            </Link>
          </div>
          <p className="party-empty-helper">계정이 없으신가요? <Link to="/register?returnTo=%2Fgroups%2Fnew">회원가입하기</Link></p>
          <Link className="party-empty-home-link" to="/"><Home size={15} aria-hidden="true"/>처음으로 돌아가기</Link>
        </>
      ) : (
        <div className="party-empty-actions">
          <Link className="button primary party-empty-action" to="/"><Home size={17} aria-hidden="true"/>홈으로 돌아가기</Link>
          <button className="button party-empty-secondary-action" type="button" onClick={back}>
            <ArrowLeft size={17} aria-hidden="true"/>이전 페이지로
          </button>
        </div>
      )}
    </div>
  </section>
}
