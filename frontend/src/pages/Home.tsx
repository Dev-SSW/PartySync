import { CalendarDays, Check, ShieldCheck, ChevronLeft, ChevronRight, Clock3, Link2, Plus, UsersRound } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { HomeParties } from '../features/party/HomeParties'
import './home.css'

/** Decorative illustration only; real party availability is shown inside the party calendar. */
function CalendarIllustration() {
  return <div className="home-calendar-art" aria-hidden="true">
    <div className="home-moon" /><div className="home-orbit" />
    <div className="home-art-party"><UsersRound size={42} /></div>
    <div className="home-art-calendar"><div className="home-art-month"><ChevronLeft size={19} /><strong>함께할 시간</strong><ChevronRight size={19} /></div>
      <div className="home-art-week">{'일월화수목금토'.split('').map(day => <span key={day}>{day}</span>)}</div>
      <div className="home-art-dates">{Array.from({ length: 35 }, (_, i) => <span key={i} className={i > 2 && i < 34 && [4,8,10,11,14,17,18,21,22,25,26,29].includes(i) ? 'art-available' : ''}>{i > 2 && i < 34 ? i - 2 : ''}</span>)}</div>
    </div><div className="home-art-clock"><Clock3 size={42} /></div>
  </div>
}
export function Home() {
  const location = useLocation()
  if (new URLSearchParams(location.search).get('accountDeleted') === '1') return <section className="page approval-success-screen">
    <div className="card approval-success-card" role="status">
      <div className="approval-success-title"><ShieldCheck size={20}/> 회원 탈퇴가 완료되었습니다</div>
      <span className="approval-success-icon"><Check size={27}/></span>
      <h1>회원 탈퇴가 완료되었습니다</h1>
      <p className="muted">계정 인증 정보와 연결된 파티 참여가 정리되었습니다. 계정에 연결되지 않은 비회원 파티 정보는 유지됩니다.</p>
      <Link className="button primary" to="/login">로그인으로 이동</Link>
    </div>
  </section>
  return <div className="home">
    {new URLSearchParams(location.search).get('accountDeleted') === '1' && <p role="status" className="feedback success">회원 탈퇴가 완료되었습니다. 계정 정보와 연결된 파티 세션이 정리되었습니다.</p>}
    <section className="home-hero">
      <div className="home-hero-copy"><h1>우리 파티,<br /><span>언제 모일</span> 수 있을까?</h1>
        <p>가능한 시간을 모으면, 함께할 시간이 보여요.<br />반복되는 일정부터 오늘의 변경까지<br className="home-mobile-break" /> 한곳에서 맞춰보세요.</p></div>
      <CalendarIllustration />
      <div className="home-hero-actions"><Link className="button primary" to="/groups/new"><Plus size={22} />새 파티 만들기</Link><Link className="button" to="/join"><UsersRound size={21} />초대 코드로 참여</Link></div>
    </section>
    <section className="home-features" aria-label="주요 기능"><h2 className="home-mobile-title">PartySync 주요 기능</h2>
      {[
        { icon: CalendarDays, title: '주간 반복 일정', text: '매주 반복되는 일정을 등록하고 관리하세요.' },
        { icon: Link2, title: '초대 링크로 참여', text: '링크나 초대 코드로 간편하게 파티에 참여해요.' },
        { icon: UsersRound, title: '한눈에 보는 공통 시간', text: '멤버의 가능한 시간을 모아 최적의 시간을 확인하세요.' },
      ].map(({ icon: Icon, title, text }) => <article className="home-feature" key={title}><span className="home-feature-icon"><Icon size={29} /></span><div><h2>{title}</h2><p>{text}</p></div></article>)}
    </section><HomeParties />
  </div>
}
