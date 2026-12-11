import { AlertCircle, Home, RefreshCcw } from 'lucide-react'
import { Link } from 'react-router-dom'
import './partyEmptyState.css'

/** Root route errors are rendered outside Layout, so show the minimal app frame here. */
export function RouteErrorState() {
  return <div className="party-route-error">
    <header className="party-route-error-header">
      <div className="party-route-error-header-inner">
        <Link to="/" className="party-route-error-brand">
          <img src="/icons/icon-192.png?v=approved-20261204" alt="" width={36} height={36}/>
          PartySync
        </Link>
        <Link to="/" className="button" aria-label="홈으로 돌아가기"><Home size={20}/></Link>
      </div>
    </header>
    <main id="main-content" className="party-route-error-content">
      <section className="party-empty-card" aria-labelledby="route-error-title">
        <span className="party-empty-kicker">TEMPORARY ERROR</span>
        <div className="party-empty-illustration" aria-hidden="true">
          <span className="party-empty-illustration-halo"/>
          <AlertCircle size={48}/>
          <span className="party-empty-decoration party-empty-decoration-top"/>
          <span className="party-empty-decoration party-empty-decoration-bottom"/>
        </div>
        <h1 id="route-error-title">화면을 불러오지 못했습니다</h1>
        <p className="party-empty-description">일시적인 문제가 발생했을 수 있습니다. 새로고침 후 다시 시도해 주세요.</p>
        <div className="party-empty-actions">
          <button type="button" className="button primary party-empty-action" onClick={() => window.location.reload()}>
            <RefreshCcw size={17} aria-hidden="true"/>새로고침
          </button>
          <Link to="/" className="button party-empty-secondary-action"><Home size={17} aria-hidden="true"/>홈으로 돌아가기</Link>
        </div>
        <p className="party-route-error-mini-warning">문제가 반복되면 고객지원으로 문의해 주세요.</p>
      </section>
    </main>
    <footer className="party-route-error-footer">
      <strong>PartySync</strong>
      <nav aria-label="서비스 안내">
        <Link to="/service-info">서비스 정보</Link>
        <Link to="/legal/terms">이용약관</Link>
        <Link to="/legal/privacy">개인정보 처리방침</Link>
        <Link to="/support">문의·신고</Link>
      </nav>
    </footer>
  </div>
}
