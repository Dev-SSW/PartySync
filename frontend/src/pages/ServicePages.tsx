import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { canPopPwaDetail, isAndroidStandalonePwa } from '../features/pwa/navigation'
import { Modal } from '../components/Modal'
import { supportGroupQuery } from '../features/support/supportContext'
import { SupportEmail } from '../components/SupportEmail'
import { ShieldCheck, FileText, ScrollText, HelpCircle, ChevronRight, ChevronDown } from 'lucide-react'
import './servicePages.css'

type DocumentKind = 'privacy' | 'terms' | 'community'
type Section = { heading: string; body: string }
const documents: Record<DocumentKind, { title: string; description: string; sections: Section[] }> = {
  privacy: {
    title: '개인정보 처리방침',
    description: 'PartySync에서 어떤 개인정보를 어떻게 처리하는지 안내합니다.',
    sections: [
      { heading: '개인정보의 처리 목적', body: '회원 인증과 계정 관리, 파티 참여 및 일정 조율, 게시판·댓글·투표·채팅 운영, 알림 제공, 부정 이용 방지와 보안 유지 목적에 필요한 정보를 처리합니다.' },
      { heading: '수집하는 정보', body: '회원가입 시 로그인 ID와 비밀번호를 입력하며 비밀번호는 해시 형태로 저장합니다. 로그인·계정 복구를 위한 세션 토큰 해시와 복구 코드 해시, 약관 동의 버전·시각을 처리합니다. 파티 참여 시 닉네임·참여 관계·일정과 게시물·댓글·투표·채팅 정보가 저장됩니다. 알림을 활성화하면 푸시 구독 엔드포인트 및 암호화 키 등 구독정보를 처리합니다. 문의·신고를 접수하면 작성한 내용과 처리 이력이 저장됩니다. 가입 시 이메일·실명·생년월일은 필수로 수집하지 않습니다.' },
      { heading: '보유기간', body: '회원 계정정보는 원칙적으로 회원 탈퇴 시까지 보관합니다. 채팅은 작성 후 6개월, 종료된 게시판 투표 및 모임 모집은 종료 후 6개월, 알림은 생성 후 30일, 개별 날짜 일정 예외는 해당 날짜가 지난 후 6개월, 처리 완료·반려된 문의·신고 및 이의제기 본문은 처리 후 90일이 경과한 건부터 정기 작업에서 순차 정리합니다. 동일 제재의 중복 이의제기를 방지하기 위한 신청 여부·시각은 제재 이력에 남으며 계정 삭제 시 제거됩니다. 비회원 일반 멤버는 마지막 활동 후 180일이 경과하면 정리 대상이 됩니다(기존 비회원 파티장은 제외). 일반 게시글·댓글은 위 자동 정리 대상에 포함되지 않을 수 있습니다. 운영 PostgreSQL 데이터베이스는 매일 자동으로 백업하며, 같은 OCI 서버 내 백업 파일을 기본 14일 보관한 뒤 정리합니다. 매주 별도의 임시 데이터베이스에 백업 복원 검증을 수행하며, 서버 외부로 백업을 복제하지 않습니다. 컨테이너 로그는 시간 기준이 아닌 용량 기준으로 순환됩니다.' },
      { heading: '계정·파티 탈퇴와 공동 콘텐츠', body: '회원 탈퇴 시 계정·인증정보와 파티 멤버십의 계정 연결을 제거하고 기존 멤버 닉네임을 ‘탈퇴한 사용자’로 변경합니다. 공동 이용을 위해 작성한 게시글·댓글·채팅 본문은 남을 수 있으며, 본문에 이용자가 직접 입력한 개인정보가 자동으로 제거되는 것은 아닙니다. 관련 개인정보의 삭제를 원할 경우 서비스 내 문의·신고 또는 개인정보 문의 이메일로 요청할 수 있습니다.' },
      { heading: '파티 내 정보 공유', body: '파티 구성원에게는 해당 파티에서 공개한 닉네임, 일정, 게시물, 댓글, 채팅과 모임·투표 결과 등이 표시될 수 있습니다. 익명 투표는 다른 참여자에게 개별 응답을 감추는 기능이며, 중복 투표 방지용 식별정보가 서버에 남을 수 있습니다.' },
      { heading: '외부 서비스와 처리위탁', body: 'PartySync 서버와 PostgreSQL 데이터베이스는 Oracle Cloud Infrastructure(OCI) 대한민국 춘천 리전(ap-chuncheon-1)에서 운영합니다. 주크박스에서 곡을 재생하면 YouTube IFrame Player API의 외부 스크립트와 영상 서비스가 브라우저에서 호출되며, Google 측에서 이용정보를 처리하거나 쿠키 등 유사 기술을 사용하고 영상 광고를 표시할 수 있습니다. 웹 푸시 알림을 활성화하면 구독 엔드포인트와 암호화 키가 저장되고 기기에 따라 Google FCM, Apple, Mozilla, Microsoft 등의 외부 푸시 중계 서버로 암호화된 알림이 전송됩니다. 푸시 서버의 실제 제공자와 데이터 처리 위치는 기기·브라우저에 따라 다를 수 있습니다. Oracle의 공개 데이터 처리 계약(DPA, 2025년 8월 14일 판)은 고객이 선택한 리전의 데이터 저장과 별개로 기술지원·사고 대응·복구 등을 위한 국외 접근 가능성을 명시합니다. 이 공개 계약의 개별 계정 적용 여부와 계약 주체·재수탁자·접근 국가의 세부사항은 현재 별도로 확인 중이며, 확인되는 내용과 필요한 고지사항은 처리방침에 반영합니다.' },
      { heading: 'Discord 모임 공유', body: '파티장이 Discord 웹훅 연동을 설정한 경우 선택한 모임 유형의 제목·예정 시간·마감 시간·참여 인원·상태·PartySync 상세 링크가 설정된 외부 Discord 채널로 전달됩니다. 웹훅 주소는 암호화하여 저장하며 개인별 일정이나 응답, 인증 토큰 및 초대코드는 전송하지 않습니다. 외부 채널에 이미 게시된 정보는 연동 해제나 파티 삭제 이후에도 자동 삭제되지 않을 수 있으며 해당 채널에서 직접 관리해야 합니다.' },
      { heading: '안전성 확보와 개인정보 파기', body: 'HTTPS 연결, 비밀번호·인증 토큰의 해시 저장, 계정·파티별 접근권한 확인을 적용합니다. 운영 배포 설정에서 Caddy HTTP 접근 로그와 SQL 바인드 로그를 비활성화하고, 컨테이너 로그는 용량 기준으로 순환 저장합니다. 회원 탈퇴 시 운영 DB의 인증정보와 계정 연결을 제거합니다. 탈퇴 이전에 작성한 공동 콘텐츠는 내용에 따라 식별 가능성이 남을 수 있으며, 기존 DB 백업에는 삭제 전 데이터가 일시적으로 남을 수 있습니다. 로컬 DB 백업은 매일 자동 실행하고 기본 14일 보관 후 정리합니다. 현재 서버 외부 백업은 운영하지 않으며 OCI 서버 또는 디스크 전체 손실 시 백업도 함께 손실될 수 있습니다. 삭제 전 데이터가 남아 있는 백업을 복원할 경우 해당 삭제 조치를 다시 확인합니다.' },
      { heading: '이용자의 권리 및 행사 방법', body: '관계 법령에 따라 개인정보 열람·정정·삭제·처리정지 등을 요청할 수 있습니다. 회원 탈퇴는 내 계정에서, 파티 참여 종료는 해당 파티에서 진행할 수 있습니다. 게시글·댓글·채팅 등에 남은 개인정보의 삭제·정정 요청은 서비스 내 개인정보 요청 또는 partysync2@gmail.com으로 접수합니다. 요청한 사람이 본인 또는 정당한 대리인인지 확인한 후 처리하며, 정정·삭제 요청의 조치 결과 또는 법령상 제한 사유와 이의제기 방법을 원칙적으로 접수일부터 10일 이내에 안내합니다. 탈퇴하여 로그인할 수 없는 경우에는 이메일로 접수해 주세요. 비밀번호·복구 코드·신분증 사본을 보내지 마세요.' },
      { heading: '만 14세 미만 이용 제한', body: 'PartySync는 만 14세 이상 사용자를 대상으로 합니다. 회원가입 및 비회원 참여 시 사용자가 만 14세 이상임을 체크박스로 직접 확인하며, 해당 확인과 필수 약관 동의가 없으면 서버가 요청을 거부합니다. 생년월일 또는 신분증을 수집하는 본인·연령 인증 절차는 제공하지 않습니다.' },
      { heading: '개인정보 관련 문의 및 정책 변경', body: '개인정보처리자 및 개인정보 보호책임자는 PartySync를 개인 운영하는 송승우입니다. 개인정보 열람·정정·삭제·처리정지 및 고충처리 요청은 서비스 내 문의·신고 또는 전용 이메일 partysync2@gmail.com으로 접수할 수 있습니다. 이 처리방침의 버전은 v1.0이며 시행일은 문서 상단에 안내합니다. 개인정보 처리 방식이나 운영 환경에 변경이 발생하면 주요 변경 사항과 적용일을 안내합니다.' },
    ]
  },
  terms: {
    title: '서비스 이용약관',
    description: 'PartySync 무료 서비스의 이용 조건과 이용자 권리·의무를 안내합니다.',
    sections: [
      { heading: '목적과 적용 범위', body: 'PartySync의 회원 및 비회원이 사용하는 일정 조율, 파티 관리, 게시판, 투표, 채팅, 주크박스 등의 기능에 적용됩니다.' },
      { heading: '가입과 이용 대상', body: '만 14세 이상 이용을 원칙으로 합니다. 회원은 로그인 ID와 비밀번호로 가입하고 필수 이용약관 동의를 기록합니다. 로그인한 회원만 파티를 생성할 수 있으며, 비회원은 초대받은 파티에 참여할 수 있습니다. 비회원 참여 시에도 만 14세 이상 자기 확인과 필수 약관 동의가 필요합니다.' },
      { heading: '무료 서비스', body: '현재 PartySync는 무료로 제공되며 결제 기능은 없습니다. 향후 별도의 유료 기능을 제공하는 경우 대상, 가격 및 관련 이용조건을 해당 기능 이용 전에 안내하고 필요한 정책을 개정합니다. 이용자의 인터넷 접속비용 및 외부 서비스 이용조건은 별도입니다.' },
      { heading: '파티 운영과 권한', body: '파티장은 파티 관리와 초대, 권한 위임 및 삭제 권한을 갖습니다. 파티장은 다른 멤버에게 권한을 위임하거나 파티를 삭제한 후 탈퇴할 수 있습니다.' },
      { heading: '콘텐츠와 이용자 책임', body: '이용자는 게시물, 댓글, 채팅, 투표 등 자신이 등록하는 콘텐츠에 대한 책임을 지며 타인의 개인정보와 지식재산권을 침해할 수 없습니다.' },
      { heading: '투표 및 외부 콘텐츠', body: '익명 투표는 다른 이용자에게 선택 결과를 숨기는 기능입니다. 주크박스는 YouTube IFrame Player API로 제공됩니다. 이 기능을 이용하는 사용자는 YouTube 이용약관의 적용에 동의하며, 재생 가능 여부와 외부 서비스의 이용 조건을 따라야 합니다.' },
      { heading: '회원 탈퇴와 정보 처리', body: '회원은 내 계정에서 탈퇴할 수 있습니다. 탈퇴한 멤버의 닉네임과 계정 연결은 정리하지만, 공동 콘텐츠의 본문에 직접 작성한 개인정보까지 자동으로 제거하는 것은 아닙니다. 개인정보 삭제 요청과 처리 기준은 별도의 개인정보 처리방침에 따릅니다.' },
      { heading: '서비스 이용 제한', body: '계정 도용, 스팸, 괴롭힘, 개인정보 침해, 악의적인 공격 등은 금지합니다. 위반 신고 및 제재 절차는 커뮤니티 운영정책에 따라 진행합니다.' },
      { heading: '서비스 변경 및 중단', body: '운영 및 보안상 필요한 점검으로 서비스가 중단될 수 있습니다. 법령상 운영자의 의무나 이용자의 권리는 무료 서비스라는 이유로 면제되지 않습니다.' },
      { heading: '약관 개정', body: '개정 시 주요 변경내용과 시행일을 공개하고 관계 법령에 따라 필요한 안내 또는 동의 절차를 진행합니다.' },
    ]
  },
  community: {
    title: '커뮤니티 운영정책',
    description: '파티 게시글·댓글·채팅·투표의 안전한 이용과 신고 절차를 안내합니다.',
    sections: [
      { heading: '적용 대상', body: 'PartySync의 회원과 비회원 모두에게 적용합니다. 파티장의 권한과 서비스 운영자의 권한은 구분됩니다.' },
      { heading: '금지 행위', body: '계정 도용, 개인정보 무단 공개, 괴롭힘, 협박, 악성코드·피싱, 반복적인 스팸, 저작권 침해, 불법 콘텐츠 및 서비스 장애 유발 행위를 금지합니다.' },
      { heading: '게시글과 채팅', body: '이용자는 본인에게 공개 또는 공유 권한이 있는 콘텐츠만 게시할 수 있으며, 다른 파티원의 사생활과 권리를 존중해야 합니다.' },
      { heading: '모임·투표', body: '투표 조작과 허위 참여를 금지합니다. 익명 투표는 다른 파티원에게 선택 사실을 공개하지 않는 기능이며 서버에서 필요한 최소 식별정보를 처리할 수 있습니다.' },
      { heading: '외부 임베드', body: 'YouTube 영상의 재생 가능 여부와 저작권 및 외부 서비스 정책을 준수해야 합니다.' },
      { heading: '신고 및 운영 조치', body: '운영정책 위반이 의심되면 서비스 내 신고·문의 기능으로 접수할 수 있습니다. 운영자는 신고와 관련 정보를 검토해 회원 계정의 이용을 1일·7일·30일 또는 종료일을 따로 정하지 않고 제한할 수 있으며, 필요한 경우 제재를 해제하거나 기간을 단축할 수 있습니다. 계정 제재와 개별 콘텐츠 삭제 기능은 구분됩니다. 현재 신고만으로 콘텐츠가 자동 삭제되지는 않습니다.' },
      { heading: '이의제기', body: '이용 제한을 받은 회원은 제한 안내 화면에서 해당 조치에 대한 이의제기를 접수할 수 있습니다. 운영자는 제재 유지, 기간 단축, 즉시 해제 중 하나를 결정하고 검토 사유를 기록합니다. 제재 대상자에게는 관련 문의 내역을 통한 처리 결과 확인 경로를 제공합니다.' },
    ]
  },
}
const cards: { key: DocumentKind; icon: typeof ShieldCheck }[] = [
  { key: 'privacy', icon: ShieldCheck }, { key: 'terms', icon: FileText }, { key: 'community', icon: ScrollText }
]
const mobilePolicyLabels: Record<DocumentKind, string> = {
  privacy: '개인정보',
  terms: '이용약관',
  community: '운영정책',
}
/** Internal policy disclosure: keep the parent signup/join form and its draft intact. */
export function PolicyModalLink({kind, children}:{kind:'privacy'|'terms';children:ReactNode}) {
  const [localOpen,setLocalOpen]=useState(false)
  const [params,setParams]=useSearchParams()
  const location=useLocation(),navigate=useNavigate()
  const pwa=isAndroidStandalonePwa()
  const open=pwa?params.get('policy')===kind:localOpen
  const doc=documents[kind]
  function showPolicy(){
    if(!pwa){setLocalOpen(true);return}
    const next=new URLSearchParams(params)
    next.set('policy',kind)
    const previous=location.state && typeof location.state==='object'?location.state:{}
    setParams(next,{state:{...previous,partySyncPolicyModal:kind},preventScrollReset:true})
  }
  function hidePolicy(){
    if(!pwa){setLocalOpen(false);return}
    const next=new URLSearchParams(params)
    next.delete('policy')
    const parent=location.pathname+(next.size?'?'+next.toString():'')
    if((location.state as {partySyncPolicyModal?:unknown}|null)?.partySyncPolicyModal===kind &&
      canPopPwaDetail(location,parent)){
      navigate(-1);return
    }
    setParams(next,{replace:true,preventScrollReset:true})
  }
  return <>
    <button type="button" className="policy-inline-link" aria-haspopup="dialog"
      onClick={showPolicy}>{children}</button>
    {open && createPortal(
      <Modal historyManaged={pwa} title={doc.title} className="policy-preview-modal" onClose={hidePolicy}>
        <p className="muted">{doc.description}</p>
        <p className="policy-preview-version">버전 v1.0 · 시행일 2026년 12월 10일</p>
        <div className="policy-preview-body">
          {doc.sections.map((section,index)=><section key={index}>
            <h3>{index+1}. {section.heading}</h3><p>{section.body}</p>
          </section>)}
        </div>
        <div className="dialog-actions">
          <button type="button" className="button primary" onClick={hidePolicy}>확인하고 돌아가기</button>
        </div>
      </Modal>,document.body)}
  </>
}

export function ServiceInfo() {
  const groupQuery=supportGroupQuery(useLocation().search)
  return <section className="page policy-page">
    <div className="eyebrow">SERVICE INFORMATION</div>
    <h1>서비스 정보</h1>
    <p className="muted">PartySync 이용 정책과 문의 안내를 확인할 수 있습니다.</p>
    <div className="policy-note" role="note">PartySync 운영 정책과 개인정보 처리 기준을 안내합니다. 개인정보 정정·삭제 요청은 서비스 내 문의 또는 운영자 이메일로 접수할 수 있습니다.</div>
    <div className="policy-card-list">
      {cards.map(({ key, icon: Icon }) => <Link key={key} className="policy-card" to={'/legal/' + key + groupQuery}>
        <Icon size={27}/><strong>{documents[key].title}</strong><span className="muted">{documents[key].description}</span><ChevronRight size={19}/></Link>)}
    </div>
    <div className="policy-contact"><p>서비스 및 개인정보 관련 문의</p><SupportEmail/><p className="muted">서비스 내 문의·신고 기능도 이용할 수 있습니다.</p></div>
    <Link className="button" to={'/support'+groupQuery}>문의·신고</Link>
  </section>
}
export function PolicyDocument({ kind }: { kind: DocumentKind }) {
  const groupQuery=supportGroupQuery(useLocation().search)
  const doc = documents[kind]
  return <article className="page policy-page policy-document-v1">
    <nav className="policy-breadcrumb"><Link to={'/service-info'+groupQuery}>서비스 정보</Link><ChevronRight size={15}/><span>{doc.title}</span></nav>
    <h1>{doc.title}</h1>
    <p className="muted">{doc.description}</p>
    <div className="policy-note" role="note">버전 v1.0 · 시행일 2026년 12월 10일</div>
    <nav className="policy-pills" aria-label="정책 종류">
      {cards.map(({key})=><Link key={key} to={'/legal/'+key+groupQuery} aria-current={key===kind?'page':undefined}
        aria-label={documents[key].title}>
        <span className="policy-pill-long">{documents[key].title}</span>
        <span className="policy-pill-short" aria-hidden="true">{mobilePolicyLabels[key]}</span>
      </Link>)}
    </nav>
    <details className="policy-mobile-toc">
      <summary><span>목차</span><small>전체 {doc.sections.length}개 항목</small><ChevronDown size={17} aria-hidden="true"/></summary>
      <nav aria-label="모바일 목차">
        {doc.sections.map((s,i)=><a key={i} href={'#policy-'+i}
          onClick={e=>e.currentTarget.closest('details')?.removeAttribute('open')}>{i+1}. {s.heading}</a>)}
      </nav>
    </details>
    <div className="policy-document-layout">
      <nav className="policy-toc card" aria-label="목차"><h2>목차</h2>{doc.sections.map((s,i)=><a key={i} href={'#policy-'+i}>{i+1}. {s.heading}</a>)}</nav>
      <div className="policy-body card">{doc.sections.map((s,i)=><section key={i} id={'policy-'+i}><h2><span>{i+1}</span>{s.heading}</h2><p>{s.body}</p></section>)}
        {kind==='privacy' && <p><a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google 개인정보 처리방침</a>에서 YouTube 관련 개인정보 처리 내용을 확인할 수 있습니다.</p>}
        {kind==='terms' && <p><a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener noreferrer">YouTube 이용약관</a>이 주크박스 기능에 적용됩니다.</p>}
      </div>
    </div>
    <div className="policy-bottom">{kind==='privacy'&&<Link className="button primary" to={'/support/new'+(groupQuery?groupQuery+'&kind=privacy':'?kind=privacy')}>개인정보 정정·삭제 요청</Link>}<Link className="button" to={'/service-info'+groupQuery}>서비스 정보로 돌아가기</Link></div>
  </article>
}
export function Faq() {
 const groupQuery=supportGroupQuery(useLocation().search)
 const items = [['계정을 잊어버렸다면?', '로그인 화면의 비밀번호 재설정을 통해, 저장해 둔 일회용 복구 코드로 비밀번호를 재설정할 수 있습니다.'], ['파티에 다시 접속하고 싶어요.', '회원은 내 파티에서 계정에 연결된 파티로 재입장할 수 있습니다. 비회원은 브라우저 참여정보를 잃으면 복구하기 어려울 수 있습니다.'], ['파티장인데 나갈 수 없어요.', '다른 적격 회원에게 권한을 위임하거나 파티를 삭제한 뒤 탈퇴할 수 있습니다.'], ['채팅 내역은 언제까지 보이나요?', '채팅 메시지는 작성 후 6개월간 조회할 수 있으며 이후 정리됩니다.']]
 return <section className="page policy-page"><div className="eyebrow">HELP</div><h1>도움말</h1><p className="muted">자주 묻는 질문을 확인하세요.</p><div className="faq-list">{items.map(([q,a])=><details key={q} className="card"><summary>{q}</summary><p>{a}</p></details>)}</div><Link className="button" to={'/service-info'+groupQuery}><HelpCircle size={17}/>서비스 정보</Link></section>
}
