import { Link } from 'react-router-dom'
import { ShieldCheck, FileText, ScrollText, HelpCircle, ChevronRight } from 'lucide-react'
import './servicePages.css'

type DocumentKind = 'privacy' | 'terms' | 'community'
type Section = { heading: string; body: string }
const documents: Record<DocumentKind, { title: string; description: string; sections: Section[] }> = {
  privacy: {
    title: '개인정보 처리방침',
    description: 'PartySync에서 어떤 개인정보를 어떻게 처리하는지 안내합니다.',
    sections: [
      { heading: '개인정보의 처리 목적', body: '회원 인증과 계정 관리, 파티 참여 및 일정 조율, 게시판·댓글·투표·채팅 운영, 알림 제공, 부정 이용 방지와 보안 유지 목적에 필요한 정보를 처리합니다.' },
      { heading: '수집하는 정보', body: '계정 가입 시 로그인 ID와 비밀번호를 등록하며 비밀번호는 해시 형태로 저장합니다. 파티 참여 닉네임, 일정, 게시물, 댓글, 투표 응답, 채팅 메시지, 푸시 구독정보는 해당 기능을 이용할 때 처리됩니다. 일반 가입에서 이메일·실명·생년월일은 필수로 받지 않습니다.' },
      { heading: '보유기간', body: '회원의 계정 정보는 원칙적으로 회원 탈퇴 시까지 보유합니다. 파티 채팅은 작성 후 6개월이 지난 메시지를 조회 대상에서 제외하고 정리합니다. 투표, 알림, 일정, 로그 및 백업의 상세 보존기간은 실제 삭제 작업 검증 후 확정합니다.' },
      { heading: '계정·파티 탈퇴와 공동 콘텐츠', body: '회원 탈퇴 시 인증정보 및 계정 연결 정보를 삭제하고, 공동 게시글·댓글 등의 콘텐츠는 작성자와 연결을 해제한 후 남을 수 있습니다. 단순히 작성자명을 감추는 것만으로 충분한 비식별 처리가 완료됐다고 보지 않습니다.' },
      { heading: '파티 내 정보 공유', body: '파티 구성원에게는 해당 파티에서 공개한 닉네임, 일정, 게시물, 댓글, 채팅과 모임·투표 결과 등이 표시될 수 있습니다. 익명 투표는 다른 참여자에게 개별 응답을 감추는 기능이며, 중복 투표 방지용 식별정보가 서버에 남을 수 있습니다.' },
      { heading: '외부 서비스와 처리위탁', body: 'PartySync는 Oracle Cloud Infrastructure에서 서비스를 운영하며 YouTube 공식 임베드를 사용할 수 있습니다. 실제 데이터 처리 리전, 위탁·국외 이전 여부 및 관련 세부사항은 공개 전에 확인하여 기재합니다.' },
      { heading: '안전성 확보와 개인정보 파기', body: '암호화된 HTTPS 연결, 비밀번호 해시, 계정·파티별 접근권한 검증 등을 적용합니다. 삭제 요청·회원 탈퇴에 따른 실제 데이터 처리 및 백업 삭제 주기는 운영 구현과 대조해 확정합니다.' },
      { heading: '이용자의 권리 및 행사 방법', body: '관계 법령에 따라 개인정보 열람·정정·삭제·처리정지 등을 요청할 수 있습니다. 회원 탈퇴는 내 계정에서, 파티 참여 종료는 해당 파티에서 진행할 수 있습니다. 개인정보 관련 문의는 서비스 내 문의·신고 또는 partysync2@gmail.com으로 접수할 수 있습니다.' },
      { heading: '만 14세 미만 이용 제한', body: 'PartySync는 만 14세 이상 사용자를 대상으로 운영할 계획입니다. 가입 및 비회원 참여 과정의 연령 확인 절차가 실제 서버에도 적용된 뒤 정책을 시행해야 합니다.' },
      { heading: '개인정보 관련 문의 및 정책 변경', body: '개인정보 관련 문의 이메일은 partysync2@gmail.com입니다. 개인정보처리자·보호책임자 표시 정보, 시행일과 정식 버전은 공개 전에 확정해야 합니다. 정책을 변경할 때에는 변경 사항을 이용자에게 알립니다.' },
    ]
  },
  terms: {
    title: '서비스 이용약관',
    description: 'PartySync 무료 서비스의 이용 조건과 이용자 권리·의무를 안내합니다.',
    sections: [
      { heading: '목적과 적용 범위', body: 'PartySync의 회원 및 비회원이 사용하는 일정 조율, 파티 관리, 게시판, 투표, 채팅, 주크박스 등의 기능에 적용됩니다.' },
      { heading: '가입과 이용 대상', body: '만 14세 이상 이용을 원칙으로 합니다. 회원은 로그인 ID와 비밀번호로 가입하고, 비회원은 초대받은 파티에 참여할 수 있습니다. 파티 생성 권한 제한은 서버에 구현한 후 적용합니다.' },
      { heading: '무료 서비스', body: 'PartySync는 무료로 제공됩니다. 이용자의 인터넷 접속비용 및 외부 서비스 이용조건은 별도입니다.' },
      { heading: '파티 운영과 권한', body: '파티장은 파티 관리와 초대, 권한 위임 및 삭제 권한을 갖습니다. 파티장은 다른 멤버에게 권한을 위임하거나 파티를 삭제한 후 탈퇴할 수 있습니다.' },
      { heading: '콘텐츠와 이용자 책임', body: '이용자는 게시물, 댓글, 채팅, 투표 등 자신이 등록하는 콘텐츠에 대한 책임을 지며 타인의 개인정보와 지식재산권을 침해할 수 없습니다.' },
      { heading: '투표 및 외부 콘텐츠', body: '익명 투표는 다른 이용자에게 선택 결과를 숨기는 기능입니다. 주크박스 콘텐츠는 YouTube 공식 임베드로 제공하므로 외부 서비스 이용조건과 제공 가능 여부에 따릅니다.' },
      { heading: '회원 탈퇴와 정보 처리', body: '회원은 내 계정에서 탈퇴할 수 있습니다. 공동 콘텐츠는 개인 식별 연결을 제거하여 보존할 수 있으며, 개인정보 처리는 별도의 개인정보 처리방침에 따릅니다.' },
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
      { heading: '신고 및 운영 조치', body: '운영정책 위반이 의심되면 신고할 수 있습니다. 운영자는 내용을 검토하고 사안에 따라 경고·콘텐츠 제한·기능 제한을 적용할 수 있습니다. 실제 접수·조치 기능이 구현되기 전에는 안내 페이지가 이를 제공한다고 표현하지 않습니다.' },
      { heading: '이의제기', body: '제재에 대한 재검토 요청을 받을 경로를 마련하고, 관련 법령과 운영규칙에 따라 처리합니다.' },
    ]
  },
}
const cards: { key: DocumentKind; icon: typeof ShieldCheck }[] = [
  { key: 'privacy', icon: ShieldCheck }, { key: 'terms', icon: FileText }, { key: 'community', icon: ScrollText }
]
export function ServiceInfo() {
  return <section className="page policy-page">
    <div className="eyebrow">SERVICE INFORMATION</div>
    <h1>서비스 정보</h1>
    <p className="muted">PartySync 이용 정책과 문의 안내를 확인할 수 있습니다.</p>
    <div className="policy-note" role="note">이 페이지의 정책 전문은 운영자 표시 정보·실제 데이터 보관기간을 확인해야 하는 검토본입니다. 공식 시행일은 아직 확정되지 않았습니다.</div>
    <div className="policy-card-list">
      {cards.map(({ key, icon: Icon }) => <Link key={key} className="policy-card" to={'/legal/' + key}>
        <Icon size={27}/><strong>{documents[key].title}</strong><span className="muted">{documents[key].description}</span><ChevronRight size={19}/></Link>)}
    </div>
    <div className="policy-contact"><p>서비스 및 개인정보 관련 문의: <a href="mailto:partysync2@gmail.com">partysync2@gmail.com</a></p><p className="muted">서비스 내 문의·신고 기능도 이용할 수 있습니다.</p></div>
    <Link className="button" to="/support">문의·신고</Link>
  </section>
}
export function PolicyDocument({ kind }: { kind: DocumentKind }) {
  const doc = documents[kind]
  return <article className="page policy-page">
    <nav className="policy-breadcrumb"><Link to="/service-info">서비스 정보</Link><ChevronRight size={15}/><span>{doc.title}</span></nav>
    <h1>{doc.title}</h1>
    <p className="muted">{doc.description}</p>
    <div className="policy-note" role="note">시행 전 검토본 · 버전 1.0 (초안) · 시행일·운영자 표시 정보 확정 필요</div>
    <nav className="policy-pills" aria-label="정책 종류">
      {cards.map(({key})=><Link key={key} to={'/legal/'+key} aria-current={key===kind?'page':undefined}>{documents[key].title}</Link>)}
    </nav>
    <div className="policy-document-layout">
      <nav className="policy-toc card" aria-label="목차"><h2>목차</h2>{doc.sections.map((s,i)=><a key={i} href={'#policy-'+i}>{i+1}. {s.heading}</a>)}</nav>
      <div className="policy-body card">{doc.sections.map((s,i)=><section key={i} id={'policy-'+i}><h2><span>{i+1}</span>{s.heading}</h2><p>{s.body}</p></section>)}</div>
    </div>
    <div className="policy-bottom"><Link className="button" to="/service-info">서비스 정보로 돌아가기</Link></div>
  </article>
}
export function Faq() {
 const items = [['계정을 잊어버렸다면?', '로그인 화면의 비밀번호 재설정을 통해, 저장해 둔 일회용 복구 코드로 비밀번호를 재설정할 수 있습니다.'], ['파티에 다시 접속하고 싶어요.', '회원은 내 파티에서 계정에 연결된 파티로 재입장할 수 있습니다. 비회원은 브라우저 참여정보를 잃으면 복구하기 어려울 수 있습니다.'], ['파티장인데 나갈 수 없어요.', '다른 적격 회원에게 권한을 위임하거나 파티를 삭제한 뒤 탈퇴할 수 있습니다.'], ['채팅 내역은 언제까지 보이나요?', '채팅 메시지는 작성 후 6개월간 조회할 수 있으며 이후 정리됩니다.']]
 return <section className="page policy-page"><div className="eyebrow">HELP</div><h1>도움말</h1><p className="muted">자주 묻는 질문을 확인하세요.</p><div className="faq-list">{items.map(([q,a])=><details key={q} className="card"><summary>{q}</summary><p>{a}</p></details>)}</div><Link className="button" to="/service-info"><HelpCircle size={17}/>서비스 정보</Link></section>
}
