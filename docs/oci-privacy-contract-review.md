# PartySync OCI 개인정보 처리 관계 검토 (2026-12-10)

## 검토 범위
- 서비스: 개인 운영 PartySync
- 운영 환경: OCI 대한민국 춘천 리전 `ap-chuncheon-1`의 VM에 Docker/PostgreSQL 직접 운영
- 저장 대상: 회원 로그인 ID·비밀번호 해시, 닉네임, 일정, 게시판, 채팅, 투표, 인증·알림·신고 이력 등
- 백업: OCI 동일 서버 내 `/opt/partysync/shared/backups`에 PostgreSQL 덤프. 별도 운영 환경변수 `BACKUP_EXPORT_HOOK` 미설정(2026-12-10 사용자 직접 확인). 외부 백업이 전혀 없는지까지 단정하지 않음.
- 계정 상태: 사용자가 OCI 콘솔 **Subscriptions 목록 공란 및 업그레이드 안내 표시**를 확인함(2026-12-10). 유료 전환 전 **Free Tier** 계정과 일치하는 증거이며, Free Trial 기간인지 Always Free 상태인지 별도 확인하지 않았음.

## Oracle Free Tier 약관 연결에서 추가 확인된 내용
- [Oracle Free Tier 한국어 FAQ](https://www.oracle.com/kr/cloud/free/faq/)는 무료 계정의 준수 조건으로 **Cloud Services Agreement(CSA)**를 직접 연결한다. 즉 구독 내역이 비어 있다고 계약 자체가 없다는 뜻은 아님.
- FAQ가 연결한 공개 [Oracle Cloud Services Agreement (Online, 2023-06-22)](https://www.oracle.com/kr/contracts/docs/cloud_csa_online_v062223_us_eng.pdf)는 서두에 **Oracle America, Inc.**를 계약 주체로 기재한다. 다만 개별 사용자 계정에 적용되는 계약 상대 법인임이 최종 확정된 것은 아니다.
- 위 공개 CSA **제5.2조(b)**는 별도의 주문 조건이 없는 한 Oracle Services의 개인정보 처리에 **해당 주문에 적용되는 DPA를 참조 편입**한다고 명시한다. 다만 적용 DPA 판본은 실제 가입/주문 시점에 따라 다를 수 있으므로 공개된 2025년 DPA가 특정 계정에 그대로 적용된다고 단정하지 않는다.
- FAQ는 **Free Tier에 SLA가 없으며**, 무료 체험 크레딧이 없는 **Always Free** 상태에서는 My Oracle Support의 공식 서비스 요청이 제한된다고 밝힌다. 따라서 개인정보 보호뿐 아니라 **서버 장애·계정 정지·데이터 손실에 대비한 서버 외부 암호화 백업 검토가 권장**된다. 서버와 같은 VM에만 존재하는 백업은 VM 삭제·계정 손실을 복구할 수 없다.

## Oracle 공개 자료에서 확인된 내용 — 계약 적용 여부와 구분
1. **Oracle Data Processing Agreement for Oracle Services (2025-08-14)**: 제2.1~2.3조는 고객을 controller, Oracle을 processor로 설명하며 서비스 제공에 필요한 호스팅·저장·백업·보안 및 기술지원을 처리 목적으로 명시.
2. **동 DPA 제6.1조**: 클라우드 서비스 개인정보는 고객 주문 또는 활성화 시 선택한 데이터센터 리전에 저장한다고 명시.
3. **동 DPA 제6.2조**: 지원, 사고 관리, 데이터 복구 등 필요한 경우 Oracle의 국외 접근 가능성을 명시. 따라서 국내 리전이라고 해서 국외 접근 가능성이 사라지는 것은 아님.
4. **동 DPA 제5.1~5.3조**: Oracle 계열사 및 제3자 재수탁자 활용 가능. 관련 목록은 My Oracle Support 문서 ID **2121811.1** 또는 서비스별 지원 경로에서 제공된다고 명시.
5. **동 DPA 제10조**: 서비스 종료 시 개인 정보 반환·삭제 등 일반 조항을 제공. PartySync가 자체 생성한 VM 내 DB 백업의 설정·파기 책임이 자동으로 Oracle에 이전되는 것은 아님.
6. **Oracle 한국어 서비스 개인정보 보호정책**: 시스템 운영 데이터와 서비스 개인정보를 구분하며, 역외 처리 가능성 및 재수탁자 조회 경로를 설명함.
7. **한국 개인정보 보호법 제26조·제28조의8·제30조**: 위탁의 문서화와 처리방침 기재, 조회를 포함한 국외 이전의 법적 근거·고지 요건을 확인해야 함. 제28조의8제1항제3호는 정보주체와의 계약 체결·이행을 위한 국외 처리위탁·보관인 경우 법정 고지 방식 등을 규정하나, PartySync의 구체적인 처리에 해당하는지는 추가 검토 필요.

**중요:** 공개 DPA가 PartySync의 무료 OCI 계정에 동일하게 적용된다는 사실, 계약 상대 법인의 정확한 명칭, Oracle 실제 접근 국가 및 재수탁자별 접근 여부는 확인되지 않았다. 이를 확인하지 않은 채 공개 정책에 임의 국가·수탁 법인·보유기간을 기재하지 말 것.

## 계정별 계약 확인 방법 (민감정보 공유 금지)
**운영자 확인(2026-12-10):** OCI 콘솔의 **Billing & Cost Management → Subscriptions 목록이 비어 있고 업그레이드 안내가 표시됨**. Oracle 공식 FAQ는 Free Trial 및 Always Free 계정과 유료 구독을 구분하며, 상시 무료 계정은 유료 구독/주문 내역이 없을 수 있다. 따라서 해당 목록이 비어 있다는 이유로 계약이 없거나 DPA가 적용되지 않는다고 단정하지 않는다. 반대로 이 사실만으로 Always Free임이 최종 확인된 것도 아니다.

1. [OCI 콘솔](https://cloud.oracle.com/) 상단 업그레이드 안내 표시 및 구독 목록 공란은 확인했다. **Subscriptions 화면에서 추가 작업 불필요**. 유료 업그레이드는 계약 확인을 위한 필수 조치가 아님.
2. Oracle의 [Free Tier 공식 FAQ](https://www.oracle.com/kr/cloud/free/faq/)에서 무료 계정에 적용되는 Cloud Services Agreement로 이동한다. [한국어/영어 계약 탐색](https://www.oracle.com/contracts/cloud-services/)도 활용하되, 공개 CSA/DPA를 해당 계정의 정확한 적용 버전으로 단정하지 않는다.
3. 가입 시 Oracle에서 발송한 서비스 개통·약관 동의 메일이 있다면 **문서명과 버전만** 확인한다. 계정 비밀번호, 테넌시 OCID, 주문 ID, 결제 상세는 공유하지 않는다.
4. **상시 무료 계정에서는 My Oracle Support에 서비스 요청을 제출할 수 없는 것이 정상일 수 있다**(Oracle FAQ 명시). 재수탁자 문서 2121811.1 접근이 제한되면 [Oracle 공식 문의](https://www.oracle.com/kr/corporate/contact/) 또는 [Free Tier 고객지원 채널](https://www.oracle.com/kr/support/support-options.html)에서 계약 문서 조회 가능 경로를 물어본다. 계약 관련 상세 회신은 무료 계정에서 보장되지 않는다.
5. 공개 자료와 실제 계약이 다르면 **실제 계정에 적용되는 계약**을 우선한다. 회신 날짜, 문서 버전 및 근거를 기록한다. 계약 적용 여부·국외 처리 국가를 확인하지 못한 부분은 미확정 상태로 유지한다.

## Oracle에 확인할 질문
- PartySync가 사용하는 OCI Free Tier / Always Free VM에 적용되는 Cloud Services Agreement와 DPA는 각각 무엇이며, 실제 계약 상대 법인의 정식 명칭·연락처는?
- 해당 서비스의 고객 데이터는 선택한 Chuncheon 리전에만 저장되는가? 사고 대응·지원·복구를 위한 국외 원격 조회가 가능한가?
- 국외 접근 가능 국가(또는 국가 목록 조회 경로), 접근 주체(Oracle 계열사/하위 수탁자), 이전 목적·항목·시기/방법·보관/접근 기간은?
- Oracle 및 하위 수탁자 목록과 해당 OCI IaaS에 적용되는 재위탁 범위·변경 통지 경로는?
- 데이터 이동 제한·국외 접근 제한 옵션이 실제 OCI 계정에서 제공되는가? 이용자가 처리방침에 기재할 공식 연락처와 국외 이전 근거는?
- VM 내 자가 운영 PostgreSQL 데이터와 백업의 삭제·복구가 Oracle 인프라 관리·보관과 어떻게 분리되는가?

## 개인정보 처리방침 기재 기준
- **현재 기재 가능:** OCI IaaS 호스팅, 실제 춘천 리전, Oracle 공개 DPA상 전 세계 지원 인력의 접근 가능성, 미확인 항목은 확인 중이라는 점.
- **계약 확인 후 기재:** 계약상 법인명·수탁 업무 및 재수탁 범위, 국외 이전에 해당한다면 법적 근거와 국가·시기·방법·받는 자·목적·기간·거부 방법 등 해당 법령상 고지항목.
- **정식 게시 전 주의:** 운영 중인데 필수 고지 내용을 '확인 중'으로 남기는 방식은 충분한 준수를 보장하지 못함. 필요한 항목을 확정하고 처리방침에 반영해야 함.

## 출처
- Oracle 2025-08-14 DPA: https://www.oracle.com/contracts/docs/data-processing-agreement-oracle-services-081425.pdf
- Oracle 한국어 서비스 개인정보 보호정책: https://www.oracle.com/kr/legal/privacy/services-privacy-policy/
- Oracle 클라우드 계약 탐색: https://www.oracle.com/contracts/cloud-services/
- Oracle Free Tier FAQ 및 고객지원 제한 / CSA 공식 링크: https://www.oracle.com/kr/cloud/free/faq/
- FAQ가 직접 연결한 CSA (2023-06-22, 공개 원문): https://www.oracle.com/kr/contracts/docs/cloud_csa_online_v062223_us_eng.pdf
- Oracle Free Tier 지원 옵션: https://www.oracle.com/kr/support/support-options.html
- 개인정보 보호법 제28조의8 조문(국가법령정보센터): https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029334869
