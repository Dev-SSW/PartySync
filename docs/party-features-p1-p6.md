# PartySync P1–P6 integrated feature handoff (Draft PR #14)

**Development branch:** feat/notification-foundation-p1 → develop (Draft, not deployed).

**Safety:** Never merge into develop/main or run production migrations/deploy without explicit approval. This document describes branch implementation and review checkpoints, not a production release.

## Feature scope

| Phase | Function | Data / endpoint | Interaction / key rules |
| --- | --- | --- | --- |
| P1 | Notification foundation | Flyway V9–V10, /api/members/me/notifications, push preferences | Ten-minute schedule merging; push cooldown and per-category settings; PWA deep links |
| P2 | Recruitment | V11–V12, /api/groups/{groupId}/recruitments | Any active party member may create, attend/decline/undecided, first-come capacity; DB row-lock serializes final seat; deadline closes; idempotent creation and deduplicated push |
| P3 | Board option polls | V13, /api/groups/{groupId}/posts/{postId}/poll | Optional poll saved with new post; public/anonymous and single/multiple independent; changes until deadline; anonymous totals hidden before closing, voter names never returned |
| P4 | Party chat | V14, /api/groups/{groupId}/chat | Per-party messages up to 500 chars; initial 50, historical cursor and delta polling each 20 s while open and visible; 6-calendar-month retention and scheduled deletion; unread-count metadata outside chat |
| P5 | Shared jukebox | V15, /api/groups/{groupId}/jukebox | One immutable default list "전체 추천곡", plus up to 20 party playlists; up to 200 YouTube IDs each; any active party member can manage songs/playlists; no audio/video downloads or proxying |
| P6 | Party games | No DB table; client + existing /chat/messages endpoint on explicit share | 2–12 equally likely wheel options (CSPRNG), 2–8 unique ladder assignments, personal on-screen last 20 results, optional chat sharing |

## Notification and load behavior

- Ordinary chat messages and playlist edits **do not generate per-message or per-song in-app or Web Push alerts**.
- Chat unread-count uses a 60-second metadata query when the chat panel is closed/visible; messages are fetched every 20 seconds only while the chat panel is open and the browser tab is active.
- Opening chat does not synchronize another user's game results or music player state.
- "CHAT" Web Push preference is shown as **support planned** until a deliberately designed batching policy is implemented.
- Recruitment and board polls use stable event keys for notification deduplication; user-visible delivery remains subject to device subscriptions and push preferences.

## Third-party playback

- YouTube IFrame Player API is loaded from \`https://www.youtube.com/iframe_api\` after the user selects a song.
- The official embed host is \`https://www.youtube-nocookie.com\`; frontend CSP explicitly allows only YouTube IFrame API script and YouTube iframe hosts, while preserving object/frame-ancestor restrictions.
- Playback, seek, shuffle, repeat and automatic next selection are **local to each device**. There is no shared queue position and no server-side audio streaming.
- Automatic next-song selection uses the IFrame API's \`ENDED\` state; browsers, YouTube provider embed permissions or autoplay policies can prevent immediate playback. Users may need to press Play in the official embed.
- The server checks the format of a YouTube video ID; **availability/ownership/embedding permission are not guaranteed**. Users should use officially embeddable videos and respect provider terms.
- Don't copy protected audio files, proxy YouTube media URLs or introduce an undocumented audio extraction service.

## P6 history and sharing policy

- Game history is **only in the current browser component state**, capped at 20 results. It is lost on refresh, route unmount or navigation to another game view; no persistent game_history table has been created.
- This is a privacy-preserving default until an explicit retention and visibility policy is approved.
- Sharing is a separate user action that sends a plain-text message using the existing party-chat API and a stable UUID for retry idempotency.
- A shared result inherits chat's 6-month retention; a result that was not shared remains local only.
- Wheel sampling is unbiased over 32-bit CSPRNG values with rejection sampling, not \`Math.random()\`; ladder rows contain nonadjacent horizontal rungs and preserve a bijective participant-to-result mapping.

## Important manual validation before production approval

1. Test on existing production-like PostgreSQL backups **in an isolated environment**, including migration V15; verify the party-deletion order and downgrade/restore plan. Flyway migrations are not automatically rolled back.
2. On desktop, tablet and 320px mobile check lounge tabs, YouTube embed (player creation, pause/play, ended→next, shuffle/repeat), wheel animation, ladder path highlights, modal focus, long labels, scrolling and empty states.
3. With at least two independent browsers and **different party accounts**, verify playlist visibility and changes, independent listening, chat result sharing, cross-party isolation and no automatic mass notifications.
4. Verify actual HTTPS production-equivalent Caddy CSP admits the official YouTube iframe/API and denies unrelated origins.
5. Simulate unavailable/private/age-restricted YouTube videos and a browser blocking third-party players/autoplay. These are expected provider limitations, not backend delivery features.
6. Check recruitment full/withdraw/rejoin concurrency and anonymous poll author visibility during/after deadline.
7. Before merge, run GitHub Actions on the branch HEAD (backend/PostgreSQL tests, frontend TypeScript/lint/tests/build, isolated deployment checks). **One Codex integrated review** follows complete implementation and green CI.
8. Request user authorization prior to merging into develop, testing integration there, opening develop→main PR and running the manual deployment workflow.

## Review focus for Codex

- Party boundaries, active-member authorization, party deletion and cascading foreign keys
- Concurrent recruitment responses, retries/deduplication, scheduled expiration and notification fan-out
- Poll anonymity, premature result disclosure and database consistency
- Chat retention, unread cursors, tab visibility, pagination gaps and spam/throttling
- YouTube embed safety (allowed URLs only, CSP, no autoplay guarantee), playlist race conditions
- Random selection fairness and ladder path/result correctness
- Accessibility/mobile keyboard/pointer behavior, integration across old routes, CI and deploy health
