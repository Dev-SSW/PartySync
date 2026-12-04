export function AuthIntro({ joining = false }: { joining?: boolean }) {
  return <aside className="card auth-intro" aria-label="PartySync 소개">
    <span className="auth-badge">PARTYSYNC · {joining ? 'JOIN A PARTY' : '일정 공유'}</span>
    <h2>{joining ? <>초대받은 파티에서,<br /><span className="accent">함께할 시간을 맞춰보세요.</span></> : <>함께할 수 있는 시간을<br />한눈에 확인하세요.</>}</h2>
    <p className="muted">{joining ? '초대 코드나 링크로 파티에 참여하세요.' : '파티별 반복 일정과 날짜별 가능 시간을 확인하고,'}<br />게시판에서 필요한 내용을 공유할 수 있습니다.</p>
    <div className="auth-calendar" aria-hidden="true"><strong>파티 캘린더</strong><div className="auth-calendar-grid">{Array.from({length: 28}, (_, i) => <span key={i} className={i % 4 === 0 ? 'bright' : i % 3 === 0 ? 'available' : ''}>{i + 1}</span>)}</div><p className="muted small-text">가능 인원이 많은 날을 한눈에</p></div>
    {joining && <p className="muted small-text">회원은 로그인 후, 비회원은 닉네임만으로 참여합니다.<br />다른 브라우저에서는 다시 로그인해 주세요.</p>}
  </aside>
}
