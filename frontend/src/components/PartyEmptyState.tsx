import { ArrowLeft, Home, SearchX, UserRoundPlus, UsersRound } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import './partyEmptyState.css'

/** 공용 빈 화면은 로그인 여부와 상관없이 파티 인증 화면의 시각 언어를 유지한다. */
export function PartyEmptyState({ kind }: { kind: 'create' | 'not-found' }) {
  const navigate = useNavigate()
  const creating = kind === 'create'
  function back() {
    if (window.history.length > 1) navigate(-1)
    else navigate('/')
  }
  return <section className="party-empty-layout" aria-labelledby="party-empty-title">
    <div className="party-empty-card">
      <div className="party-empty-symbol" aria-hidden="true">{creating ? <UsersRound size={35} /> : <SearchX size={35} />}</div>
      <h1 id="party-empty-title">{creating ? <>파티를 만들려면<br/>로그인이 필요합니다</> : '페이지를 찾을 수 없어요'}</h1>
      <p className="party-empty-description">{creating
        ? <>파티 생성과 파티장 권한은 회원에게 제공됩니다.<br/>로그인한 뒤 파티를 만들고 초대 링크를 공유하세요.</>
        : <>요청한 페이지가 없거나 주소가 변경됐습니다.<br/>초대 링크라면 주소가 올바른지 확인해 주세요.</>}</p>
      <Link className="button primary party-empty-action" to={creating ? '/login?returnTo=%2Fgroups%2Fnew' : '/'}>
        {creating ? <UserRoundPlus size={18}/> : <Home size={18}/>}
        {creating ? '로그인하고 파티 만들기' : '처음으로 돌아가기'}
      </Link>
      {creating ? <p className="party-empty-secondary">계정이 없다면 <Link to="/register?returnTo=%2Fgroups%2Fnew">회원가입하기</Link></p> : <button className="party-empty-secondary party-empty-back" type="button" onClick={back}><ArrowLeft size={16}/>이전 페이지로 돌아가기</button>}
      {creating && <div className="party-empty-bottom"><Home size={16}/><Link to="/">처음으로 돌아가기</Link></div>}
    </div>
  </section>
}
