# PartySync

> 여러 사람이 가능한 시간을 공유하고, 모임을 조율하는 일정 관리 웹서비스입니다.

**개인 프로젝트 · 웹/PWA · AI 활용 개발 · 운영 중**

**서비스 바로가기:** [PartySync](https://leoan.p-e.kr)

게임 파티의 일정을 메신저에서 매번 확인하는 불편함에서 출발했습니다. 반복 일정과 날짜별 변동을 등록하면 파티원들의 가능한 시간을 한눈에 확인할 수 있으며, 모임 투표를 통해 실제 약속을 정할 수 있습니다.

ChatGPT와 Codex를 활용해 프론트엔드와 백엔드를 구현하고, 직접 기능 기획·UI/UX 설계 및 검수·OCI 배포·운영 환경 검증을 진행했습니다. 배포 후 확인한 사용자 경험과 알림 문제를 바탕으로 서비스를 개선했습니다.

## 서비스 화면

<p align="center">
  <img src="https://raw.githubusercontent.com/Dev-SSW/PartySync/0b5b2beb4c7a78df4a1d22258a232f48b102a312/desktop/P-calendar-day.png" alt="PC 월간 캘린더와 선택 날짜 상세" width="75%" />
  <img src="https://raw.githubusercontent.com/Dev-SSW/PartySync/0b5b2beb4c7a78df4a1d22258a232f48b102a312/mobile-viewport/P-calendar-day.png" alt="모바일 월간 캘린더" width="22%" />
</p>

*2026-12-16 기준 React/CSS 화면을 Mock API로 자동 캡처한 예시입니다.*

[일정 설정](https://github.com/Dev-SSW/PartySync/blob/0b5b2beb4c7a78df4a1d22258a232f48b102a312/desktop/S-01-schedule.png) · [모임 투표](https://github.com/Dev-SSW/PartySync/blob/0b5b2beb4c7a78df4a1d22258a232f48b102a312/desktop/R-03-recruitment-detail.png) · [게시판](https://github.com/Dev-SSW/PartySync/blob/0b5b2beb4c7a78df4a1d22258a232f48b102a312/desktop/B-01-board.png) · [주크박스](https://github.com/Dev-SSW/PartySync/blob/0b5b2beb4c7a78df4a1d22258a232f48b102a312/desktop/L-01-jukebox.png) · [팀 밸런서](https://github.com/Dev-SSW/PartySync/blob/0b5b2beb4c7a78df4a1d22258a232f48b102a312/desktop/L-04-team-result.png) · [전체 UI 캡처](https://github.com/Dev-SSW/PartySync/tree/ui-screenshots)

## 주요 기능

| 영역 | 구현 기능 |
| --- | --- |
| 일정 조율 | 월간 캘린더, 반복·주간·날짜별 일정 설정, 시간별 가능 인원 확인, 모이기 좋은 날짜 추천 |
| 모임 투표 | 날짜·시작 시간·정원 설정, 참여/불참/미정 응답, 마감 및 참여 현황 확인 |
| 파티·계정 | 초대 링크 및 코드, 비회원 참여와 계정 연결, 기본 파티, 파티장 권한 위임·파티 나가기·강퇴·파티 삭제, 일회용 복구 코드 |
| 게시판·채팅 | 공지·게시글·댓글, 공개·익명 / 단일·복수 선택 투표, 파티 채팅 |
| 알림·PWA | 홈 화면 설치, 인앱 알림함, Web Push, 파티별 수신 설정, 조용한 시간, 개별·통합 표시 |
| 파티 놀이 | YouTube 기반 주크박스와 공유 플레이리스트, 돌림판·사다리, 티어 기반 5:5 팀 밸런서 |
| 서비스 운영 | 공지사항, 문의·신고, 관리자 처리와 이용 제한, 데이터 보관·자동 정리 정책 |

## 기술 스택

| 영역 | 기술 |
| --- | --- |
| Backend | Java 21, Spring Boot 4.1.2, Spring Security, Spring Data JPA, JDBC |
| Database | PostgreSQL 17, Flyway |
| Frontend | React 19, TypeScript 6, Vite, TanStack Query, React Router, Tailwind CSS |
| PWA / Notification | Service Worker, Web Push, VAPID |
| Infra / CI/CD | OCI, Docker Compose, Caddy, GitHub Actions, GHCR, systemd |
| Testing | JUnit, PostgreSQL 통합 테스트, Vitest, React Testing Library, Playwright |

## 시스템 아키텍처

```mermaid
flowchart LR
    U[웹 브라우저 / 설치 PWA]
    subgraph OCI[OCI · Docker Compose]
        C[Caddy / React 정적 파일]
        A[Spring Boot REST API]
        D[(PostgreSQL 17)]
        C -->|/api| A
        A -->|JPA / JDBC| D
    end
    P[Web Push 서비스]
    U -->|HTTPS| C
    A -->|VAPID| P
    P --> U
```

단일 OCI 서버에 프론트엔드·백엔드·DB를 컨테이너로 운영합니다. Caddy에서 HTTPS와 동일 Origin의 API 프록시를 제공하고, 백엔드와 DB는 내부 네트워크로 분리합니다. Web Push는 브라우저의 푸시 서비스를 통해 전달합니다.

## 핵심 설계

**일정 모델과 집계.** 요일별 반복 일정과 날짜별 예외를 분리해 매일의 일정을 중복 저장하지 않습니다. 서버는 30분 구간으로 참여 인원을 집계하고, UI는 한 시간의 두 구간 모두 가능한 인원을 표시합니다. 월간 조회 결과를 활용해 이미 지난 날짜를 제외한 추천 날짜를 계산합니다.

**계정·파티 인증.** DB에 해시를 저장하는 Opaque Bearer Token을 사용하고 계정 세션과 파티 멤버 세션을 분리합니다. 로그인 복원 토큰을 HttpOnly 쿠키로 전달해 회전시키며, 기기별 세션 폐기와 일회용 복구 코드 기반 비밀번호 재설정을 지원합니다.

**데이터 정합성.** 일정 변경은 트랜잭션과 멤버 행 잠금으로 직렬화합니다. 모임 투표의 정원 경쟁은 모집 행 잠금으로 제어하고, 생성 재시도에는 멱등 키를 사용합니다. 파티 소속과 권한은 서버에서 검증하며 DB 제약으로 중복·잘못된 참조를 방지합니다.

**알림 처리와 중복 방지.** 인앱 알림과 OS 푸시를 분리합니다. 일정 변경·댓글은 30초 단위로 묶고, 주요 단일 이벤트는 추가 묶음 대기 없이 발송 대상으로 등록합니다. 트랜잭션 커밋 후 발송 워커를 깨우며, 주기적인 복구 스캔으로 미처리 발송을 확인합니다. 발송권과 이벤트 식별자를 이용해 재시도·중복 처리 위험을 줄이고, Service Worker에서는 중요 알림 우선·개별·통합 표시 모드를 지원합니다.

**저사양 서버를 고려한 요청 제어.** 채팅 메시지는 패널을 열고 화면이 활성화된 경우에만 20초 간격으로 조회하고, 패널이 닫히면 읽지 않은 건수만 조회합니다. 푸시 발송 I/O는 정기 작업과 분리하며, 미발송 행을 대상으로 한 부분 인덱스로 발송 대상 조회 범위를 줄입니다.

**팀 구성 알고리즘.** 참가자 10명의 티어 점수를 기준으로 대칭 중복을 제외한 126가지 5:5 조합을 비교해 점수 차와 티어 분포를 고려한 팀 구성을 제안합니다.

## 운영 피드백과 문제 해결

| 문제 | 개선 과정 |
| --- | --- |
| 푸시 도착 지연 및 불필요한 DB 조회 | 변경이 잦은 일정·댓글과 단일 이벤트의 발송 정책을 분리했습니다. 짧은 간격의 반복 검사 대신 커밋 후 워커 깨우기와 60초 복구 스캔을 적용하고, 미발송 행 부분 인덱스를 추가했습니다. [PR #50](https://github.com/Dev-SSW/PartySync/pull/50) |
| OS 알림 아이콘 불일치 및 알림 누적 | 공통 PartySync 아이콘을 사용하고, 발송 ID와 활성 OS 알림을 기준으로 중복·통합 표시를 처리하도록 개선했습니다. 카드 삭제 시 집계 초기화와 조회 실패 시의 안전한 표시를 검증했습니다. [PR #52](https://github.com/Dev-SSW/PartySync/pull/52) · [PR #60](https://github.com/Dev-SSW/PartySync/pull/60) |
| Android PWA 뒤로가기 | 방문 기록이 쌓이거나 이전 상세 화면으로 복귀하는 문제를 화면 계층 기반 이동으로 개선했습니다. 동급 메뉴의 이력을 정리하되 상세·편집·모달 등 상위 화면으로 돌아가는 흐름과 미저장 입력 보호를 유지합니다. |

최종 푸시 개선 후 Android 실기기에서 앱 미실행·백그라운드·잠금 상태 수신, 아이콘, 클릭 이동, 개별·통합 표시를 직접 확인했습니다. 실제 수신 시점은 기기·브라우저·푸시 중계 서비스의 영향을 받습니다.

## 배포 및 운영

### 운영 환경

OCI Always Free의 약 1GB RAM 인스턴스에 Docker Compose로 서비스를 배포하고, 2GiB Swap을 설정했습니다. 컨테이너별 메모리 제한, JVM·DB 커넥션 풀 설정을 통해 제한된 자원에서 운영할 수 있도록 구성했습니다.

Caddy가 HTTPS 인증서 발급·갱신과 API 프록시를 담당하며, 인증서와 PostgreSQL 데이터는 영구 볼륨에 보존합니다. 백엔드·DB 포트는 외부에 공개하지 않고, 운영 서버 접근은 SSH 키를 사용합니다.

### CI/CD

```mermaid
flowchart LR
    Dev[기능 브랜치 / develop] --> Main[main 병합]
    Main --> CI[GitHub Actions CI]
    CI -->|성공| GHCR[GHCR 이미지 게시]
    GHCR --> Manual[SHA 지정 수동 배포]
    Manual --> OCI[OCI Docker Compose]
    OCI --> Health[상태 확인 / 운영 점검]
```

- PR과 브랜치의 CI에서 백엔드·PostgreSQL 통합 테스트, 프론트엔드 타입 검사·린트·테스트·빌드, 격리된 배포 Smoke Test를 수행합니다.
- 검증된 `main` 커밋의 백엔드·웹 이미지를 같은 SHA로 GHCR에 게시합니다. 수동 배포에서 해당 SHA를 선택하고 이미지 revision과 기존 DB 백업을 확인한 후 컨테이너를 교체합니다.
- 배포 후 컨테이너 상태, HTTPS `/healthz`, 현재 배포 버전과 주요 서비스 기능을 점검합니다. 이전 이미지 재배포와 DB 복구는 별도 절차로 관리합니다.

### 백업 및 복원 검증

- `pg_dump` Custom Dump와 SHA-256 체크섬을 이용해 매일 DB 백업을 수행하고, 기본 14일 동안 보관합니다.
- 별도 임시 DB에 백업을 복원해 데이터와 스키마를 검증하고 삭제하는 작업을 systemd 타이머로 자동화했습니다.
- 2026년 12월 10일 운영 환경에서 백업·체크섬 검증·임시 DB 복원 및 삭제를 직접 실행하고 성공을 확인했습니다.

[운영 배포·백업 문서](docs/deployment.md) · [배포 워크플로](.github/workflows/deploy.yml)

## 검증 및 개발 방식

**AI 활용 범위:** ChatGPT·Codex로 프론트엔드와 백엔드 구현을 진행했습니다. 직접 요구사항을 정의하고 화면 시안을 검토·승인했으며, 구현 결과 및 Codex 검증 결과에 따라 수정 방향을 결정하고 배포·운영 환경에서 기능을 확인했습니다.

**개발 절차:** 요구사항 정의 → PC·모바일 시안 승인 → 기능 브랜치 구현 및 CI → Codex 독립 코드 검증 → `develop` 통합 검증 → `main` 병합 → 이미지 게시 및 운영 배포 → 사용자 확인.

**화면 검증:** Playwright가 `main`의 React/CSS 화면을 Mock API로 자동 캡처하고 PC·모바일 아카이브를 갱신합니다. 최신 기능 릴리스(2026-12-16)에서는 [257건의 캡처](https://github.com/Dev-SSW/PartySync/blob/0b5b2beb4c7a78df4a1d22258a232f48b102a312/manifest.json)가 성공했으며 partial·failed는 0건입니다. 이는 화면 검증 결과이며 실제 서비스의 기능 검증과 구분합니다.

[최종 기능 릴리스 PR](https://github.com/Dev-SSW/PartySync/pull/60) · [CI 실행 기록](https://github.com/Dev-SSW/PartySync/actions/runs/49712064467) · [운영 배포 실행 기록](https://github.com/Dev-SSW/PartySync/actions/runs/49713037642)

## 상세 문서

- [운영 배포·백업·복구](docs/deployment.md)
- [OS 푸시 표시 방식](docs/push-display.md)
- [문의·신고 기능과 운영자 처리](docs/support-report-flow.md)
- [UI 캡처 자동화](docs/ui-capture.md)
- [DB 마이그레이션](src/main/resources/db/migration) · [백엔드 코드](src/main/java/github/partysync) · [프론트엔드 코드](frontend/src)
- [로컬 실행 및 검증](docs/local-development.md)
