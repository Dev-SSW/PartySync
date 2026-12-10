# PartySync OCI 개인정보 처리 관계 검토 (2026-12-10)

## 검토 범위
- 서비스: 개인 운영 PartySync
- 운영 환경: OCI 대한민국 춘천 리전 `ap-chuncheon-1`의 VM에 Docker/PostgreSQL 직접 운영
- 저장 대상: 회원 로그인 ID·비밀번호 해시, 닉네임, 일정, 게시판, 채팅, 투표, 인증·알림·신고 이력 등
- 백업: OCI 동일 서버 내 `/opt/partysync/shared/backups`에 PostgreSQL 덤프. 별도 운영 환경변수 `BACKUP_EXPORT_HOOK` 미설정(2026-12-10 사용자 직접 확인). 외부 백업이 전혀 없는지까지 단정하지 않음.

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
1. [OCI 콘솔](https://cloud.oracle.com/)에 계정 소유자로 접속하여 **Billing & Cost Management → Subscriptions**에서 계약/구독 유형을 확인한다. 정확한 계약 명칭·버전은 구독 페이지가 아닌 최초 가입 시 약관, 주문 문서 또는 고객지원에서 확인해야 할 수 있다.
2. 가입 당시 OCI 계약/서비스 주문서/약관 수락 기록에서 법인명, 적용 DPA 버전 및 갱신 조건을 확인한다.
3. [My Oracle Support](https://support.oracle.com/)에서 **Document ID 2121811.1**의 재수탁자 목록 확인을 시도한다. 무료 계정이어서 접근이 어렵다면 OCI Support 경로 또는 Oracle 공식 문의로 회신을 요청한다.
4. 공개 자료와 실제 계약이 다르면 **실제 계정에 적용되는 계약**을 우선한다. 회신 날짜, 문서 버전, 고지 근거를 기록한다.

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
- OCI 콘솔 구독 안내: https://docs.oracle.com/en-us/iaas/Content/GSG/Tasks/buysubscription.htm
- 개인정보 보호법 제28조의8 조문(국가법령정보센터): https://www.law.go.kr/LSW/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1029334869
