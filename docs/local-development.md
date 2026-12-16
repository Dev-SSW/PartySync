# PartySync 로컬 개발 및 검증

[README](../README.md)

## 개발 환경

Java 21, Node.js 24 이상, PostgreSQL 17과 `psql`을 준비합니다. Gradle은 저장소의 Wrapper를 사용합니다. 로컬 개발 실행 자체에는 Docker가 필수는 아닙니다.

## 개발·테스트 DB 준비

PostgreSQL 관리자 계정으로 `psql -U postgres`에 접속합니다. 개발과 테스트 DB를 분리하며, 이미 준비된 계정·DB는 다시 생성하지 않습니다.

```sql
CREATE ROLE raidsync_local LOGIN;
\password raidsync_local
CREATE DATABASE raidsync OWNER raidsync_local;
CREATE ROLE raidsync_test LOGIN;
\password raidsync_test
CREATE DATABASE raidsync_test OWNER raidsync_test;
\q
```

프로젝트 루트의 [`.env.example`](../.env.example)을 `.env`로 복사하고 접속 정보를 입력합니다. 기존 `.env`를 덮어쓰지 않습니다.

| 변수 | 로컬 설정 예시 |
| --- | --- |
| `DB_URL` | `jdbc:postgresql://localhost:5432/raidsync` |
| `DB_USERNAME`, `DB_PASSWORD` | 개발 DB 계정과 로컬 비밀번호 |
| `TEST_DB_URL` | `jdbc:postgresql://localhost:5432/raidsync_test` |
| `TEST_DB_USERNAME`, `TEST_DB_PASSWORD` | 테스트 전용 계정과 로컬 비밀번호 |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:5173` |
| `AUTH_COOKIE_SECURE` | 로컬 HTTP에서만 `false`; 운영은 기본 `true` |

`.env`는 Git에서 제외합니다. IntelliJ 실행 시 작업 디렉터리를 프로젝트 루트로 지정합니다. 테스트 DB는 localhost의 `_test`로 끝나는 이름을 사용해야 하며 개발 DB와 같을 수 없습니다. 실제 운영 환경값·비밀번호·VAPID 비밀 키는 로컬 예제와 분리합니다.

## 실행

프로젝트 루트에서 백엔드를 실행합니다. Flyway가 마이그레이션을 적용하고 Hibernate가 매핑을 검증합니다.

```powershell
.\gradlew.bat bootRun
```

별도 터미널에서 프론트엔드를 실행합니다.

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

`http://localhost:5173`에서 접속합니다. `/api`는 Vite 프록시가 기본 백엔드 포트 `8080`으로 전달합니다. 포트 변경 시 [`frontend/.env.example`](../frontend/.env.example)의 `API_PROXY_TARGET`과 허용 Origin을 확인합니다. `VITE_` 변수는 브라우저에 공개되므로 비밀값을 넣지 않습니다.

위 명령은 Windows PowerShell 기준입니다. macOS/Linux에서는 `.\gradlew.bat` 대신 `./gradlew`, `npm.cmd` 대신 `npm`을 사용합니다.

## 테스트

API 통합 테스트는 테스트 데이터를 정리하므로 개발·운영 DB를 사용하지 않습니다. 접속 대상 제한과 권한은 [테스트 DB 초기화 코드](../src/test/java/github/partysync/support/TestDatabaseInitializer.java)를 참고합니다.

```powershell
.\gradlew.bat clean build
```

DB 없이 실행할 수 있는 단위 테스트 예시:

```powershell
.\gradlew.bat test --tests '*AvailabilityCalculatorTest' --tests '*MinuteRangeTest' --tests '*MemberTokenServiceTest' --tests '*DatabaseConstraintsTest' --tests '*TestDatabaseInitializerTest'
```

프론트엔드 검증은 `frontend`에서 실행합니다.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

Docker Engine·Compose와 Bash를 사용할 수 있는 환경에서 프로젝트 루트의 `node deploy/smoke.mjs`로 배포 구성을 검증합니다. 실제 기기 설치·푸시 표시·외부 HTTPS 환경은 별도 검증 대상입니다.

- [CI 워크플로](../.github/workflows/ci.yml)
- [운영 배포](deployment.md)
- [UI 자동 캡처](ui-capture.md)
