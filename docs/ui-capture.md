# PartySync UI 자동 캡처

## 목적과 제한
GitHub main 브랜치의 **React 컴포넌트와 CSS를 Vite로 실행**하고 Playwright/Chromium으로 화면을 캡처한다. 실서비스는 호출하지 않고, 브라우저에서 `/api` 요청을 전부 테스트 데이터로 대체한다.

- 기본 데스크톱: 1440×900, 모바일: 390×844. 주요 화면은 1000·999·761·760·320px 너비에서도 확인한다. 모바일 실제 뷰포트 이미지는 해상도별 디렉터리에 분리한다.
- 기본 라우트, 파티 OWNER/MEMBER 차이, 게시판 빈 상태, 패널·모달 등 시나리오 포함.
- 시나리오마다 신규 브라우저 컨텍스트 사용. **실계정·실토큰·실DB 금지**.
- 화면 렌더링에 실패하거나 Mock API가 누락되면 manifest.json에 `failed`/`partial`로 표시한다. **한 건이라도 실패 또는 부분 캡처이면 CI를 실패 처리**하며, 정상/실패 이미지는 Actions Artifact에 보관한다. main 화면 아카이브는 모든 시나리오가 성공한 경우에만 갱신한다.
- Mock 응답은 UI 디자인 검수용이고 실제 서버 동작·콘텐츠·알림 기능 검증을 대체하지 않는다.
- 일회용 복구 코드 원문 발급·실제 푸시·파괴적 조작 완료는 제외한다. 확인 대화상자만 촬영한다.

## 자동 실행 및 장기 저장
1. 작업 PR이 최종 검증을 통과하면 `main`에 병합한다.
2. `main`에 새 커밋이 반영될 때마다 **UI 디자인 캡처** 워크플로가 자동 실행된다. Actions의 **Run workflow → main**으로 수동 재실행도 가능하다.
3. 1440×900, 390×844 캡처를 생성한다. Actions **Artifacts**는 ZIP 원본을 30일간 제공한다.
4. 성공적으로 이미지 수집 작업을 완료하면 `ui-screenshots` **별도 브랜치**에 최신 PC·모바일 PNG, `manifest.json`, 이미지 링크가 담긴 `README.md`를 갱신한다.
5. 다음 채팅에서 화면이 필요하면 [PartySync UI 스크린샷 저장소 브랜치](https://github.com/Dev-SSW/PartySync/tree/ui-screenshots)와 [manifest](https://github.com/Dev-SSW/PartySync/blob/ui-screenshots/manifest.json)를 기준으로 확인한다. **이 브랜치는 최초 성공 실행 후 생성된다.**
6. Notion은 디자인 승인 기준과 변경 이력에 집중한다. PNG 파일을 Notion에 중복 업로드할 필요는 없다.

**주의:** GitHub Actions의 브랜치 쓰기 권한이 저장소 설정에서 제한되어 있다면 게시 작업이 실패할 수 있다. `ui-screenshots` 게시 결과까지 확인해야 영구 보관이 완료된 것이다.

매번 저장되는 것은 최신 스냅샷이며, 이전 커밋의 ZIP은 Actions 보관 정책을 따른다. 오래된 이미지 전체를 무기한 유지하는 구성은 아니다.

## 로컬 실행
Node.js 24 이상에서 저장소 루트에서 실행한다.

```bash
npm ci --prefix frontend
npm install --prefix tools/ui-capture --no-audit --no-fund --package-lock=false
npm exec --prefix tools/ui-capture -- playwright install chromium
npm run dev --prefix frontend -- --host 127.0.0.1 --port 5173
```

다른 터미널에서:

```bash
CAPTURE_BASE_URL=http://127.0.0.1:5173 node tools/ui-capture/capture.mjs
```

결과: `ui-capture-output/desktop/*.png`, `ui-capture-output/mobile/*.png`, `ui-capture-output/manifest.json`.

## 관리
- 새 화면 또는 UI 상태 추가: `tools/ui-capture/capture.mjs`의 `pages`/`overlays` 배열 확장.
- 필요한 테스트 데이터 추가: `tools/ui-capture/mock-api.mjs` 수정.
- 실제 서비스 기능과 디자인 CSS에는 영향을 주지 않는다.
- 모든 목록을 의미 있는 화면으로 캡처했는지 `manifest.json`에서 검수한다. 자동 캡처에 실패한 이미지를 '승인된 디자인'으로 표기하지 않는다.
