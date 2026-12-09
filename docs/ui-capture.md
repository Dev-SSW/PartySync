# PartySync UI 자동 캡처

## 목적과 제한
GitHub main 브랜치의 **React 컴포넌트와 CSS를 Vite로 실행**하고 Playwright/Chromium으로 화면을 캡처한다. 실서비스는 호출하지 않고, 브라우저에서 `/api` 요청을 전부 테스트 데이터로 대체한다.

- 데스크톱: 1440×900, 모바일: 390×844.
- 기본 라우트, 파티 OWNER/MEMBER 차이, 게시판 빈 상태, 패널·모달 등 시나리오 포함.
- 시나리오마다 신규 브라우저 컨텍스트 사용. **실계정·실토큰·실DB 금지**.
- 화면 렌더링에 실패하거나 Mock API가 누락되면 manifest.json에 `failed`/`partial`로 표시. 실패 시 워크플로도 실패 처리한다.
- Mock 응답은 UI 디자인 검수용이고 실제 서버 동작·콘텐츠·알림 기능 검증을 대체하지 않는다.
- 일회용 복구 코드 원문 발급·실제 푸시·파괴적 조작 완료는 제외한다. 확인 대화상자만 촬영한다.

## 실행
1. 작업 PR을 검토하고 `main`에 병합한다.
2. GitHub → Actions → **UI 디자인 캡처** → **Run workflow** → `main` 실행.
3. 실행 결과의 **Artifacts**에서 `partysync-ui-capture-{SHA}` 파일을 내려받는다.
4. ZIP 안의 `desktop`, `mobile` 디렉터리와 `manifest.json`의 상태를 확인한다.
5. 검수한 PNG만 Notion PartySync 디자인 아카이브에 등록한다. SHA·화면 ID·PC/모바일을 기록한다.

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
