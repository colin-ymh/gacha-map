# 모바일 웹 사업자 신청 링크

## Request
DM·이메일 답장이나 앱 설치 없이 기존/신규 매장 신청 링크에서 제출까지 진행한다.

## Scope
기존 `/ko/shop-application[?shopId=<UUID>]`, 후보 조회와 v2 제출 API 재사용. 로그인 복귀 수정, 대상 조회 대기·오류·검색 복구, 접수 완료 화면과 중복 제출 방지.

## Out of Scope
앱 화면 개편, DB/마이그레이션/환경·배포 설정, 권한 자동 부여, 심사 기준·자동화 변경, 발송·모집 페이지·유료 서비스.

## Relevant Files
- Notion 사업자 샵 등록 기획 `36c203d520db8164945eeb078feb1382` (확인: 2026-12-08)
- Penpot 서비스 UI 신규 등록·소유권 신청·후보 보드 (확인: 2026-12-08)
- 웹 shop-application 페이지/폼, auth callback, 4개 언어 메시지
- 앱 shop-application.tsx / shop-applications.tsx (기존 동작 조사만)

## Plan
1. 기존 URL을 유지하고 제목을 명확히 한다. 매장명·주소는 GET 조회 결과로만 표시한다.
2. 인증 상태와 조회를 명시적으로 처리하고 대상이 없거나 이미 소유자가 있으면 폼을 차단한다. 잘못된 UUID·빈 ID도 신규 등록으로 해석하지 않는다.
3. 오류 화면에서 기존 인증된 후보 API로 검색하고 매장을 선택해 신청 경로로 복귀한다. 일시 오류는 재시도한다.
4. OAuth callback의 `next`와 로그인 팝업의 `returnUrl` 불일치를 수정하고 동일 오리진 제한을 유지한다.
5. 기존 후보 전환·입력 보존·제출 검증을 유지한다. 접수 후 폼을 완료 화면으로 대체하며 승인 전임을 명시한다.
6. 모바일 브라우저에서는 인증/조회/제출을 격리한 응답으로 검증하고 DB 쓰기는 수행하지 않는다. 실제 OAuth와 운영 접수 미검증은 분리 보고한다.

## Verification
웹 타입·lint·테스트, 대상 조회 대기·잘못된/없는/소유된 ID·조회 실패·경로 변경, OAuth 복귀 및 외부 URL 차단, 기존 후보 전환, 두 신청 유형의 POST와 접수 완료·재제출 차단. 390px 브라우저에서 확인. 운영 URL은 읽기 전용 확인.

## Risks / Questions
외부 OAuth 실제 로그인은 별도 실계정 검증이 필요하다. 브라우저의 제출 성공은 API 모의 응답으로 검증하므로 운영 저장·운영 자동화 검증과 구분한다. Notion의 오래된 좌표/증빙 MVP 설명보다 현재 엄격한 v2 API를 유지한다.

## Adversarial Review
GET·검색만으로 권한·매장을 변경하지 않는다. 오래된 조회가 다른 ID의 폼을 열지 않도록 취소/키를 적용한다. 제출 시 서버가 소유권·활성 상태를 재검증한다. UUID는 링크 유효성 안내이며 권한 증명이 아니다. 외부 복귀 URL을 허용하지 않는다. 기존 사용자 작업을 보존한다.

## Final Plan
새 서비스·DB 변경 없이 기존 경로에 한정해 인증 복귀와 신청 화면 상태를 보완한다. Penpot 상태 화면을 먼저 추가하고 구현 후 대조한다. 테스트와 브라우저 검증 결과 및 배포 전 URL 형식을 남긴다.

## Implementation / Verification Results
- 웹·앱 모두 기존 `/shop-application`과 `shopId` 분기를 사용하고 v2 제출 API를 공유한다. 앱은 로그인 모달과 접수 Alert, 신청 내역의 pending/approved/rejected 표시가 있다. 앱 파일은 변경하지 않았다.
- 웹 신규 폼의 기존 이름 후보 API, 선택 시 공통 입력·첨부 보존, claim 제출 전환을 그대로 재사용했다.
- 웹에서는 이름·주소 조회 완료까지 폼을 차단한다. 빈 ID, 중복 query ID, UUID 오류, 비공개/없는 매장, 소유자 연결, 조회 장애를 구분한다. 오류 화면에서 기존 매장 후보를 검색해 재진입할 수 있다.
- Google/Apple 콜백이 로그인 팝업의 `returnUrl`을 읽도록 수정했다. 기존 `next`와 동일 오리진 검증은 유지한다. 카카오·네이버 기존 경로는 변경하지 않았다.
- 390×844 Playwright: 기존 링크의 이름·주소와 입력 생략, 카카오 로그인 진입의 원래 경로·ID 보존, 격리 세션으로 원래 신청 화면 복귀, 잘못된 ID/404와 검색 복구, 신규 폼의 후보 선택 후 관리 권한 신청 전환, 두 유형의 제출 및 접수 화면, 가로 넘침 없음 확인.
- 브라우저의 인증·매장·후보·지오코딩·우편번호·제출 응답은 격리했다. 신규 제출은 좌표·증빙 multipart, 기존 매장 제출은 `claim_shop`, ID 및 신규 정보 null을 확인했다. 운영 DB 쓰기/승인/자동화 실행은 하지 않았다. 실제 외부 OAuth 완료·운영 저장은 미검증이다.
- 운영 경로 읽기 전용 GET: 공용과 `?shopId=<UUID>` 모두 HTTP 200 (로그인 진입 제공). 이번 변경은 로컬이며 미배포다. 예시 UUID는 형식 확인용으로 실제 매장이 아니다.
- Penpot 서비스 UI에 오류·접수 상태 보드와 검토한 모바일 웹 구현 캡처 3개를 동기화했다.
- 최초 전체 웹 검증: 타입 검사 성공, lint 오류 0/기존 경고 7개, 테스트 83파일/689개 통과. 최종 결과는 아래에 추가한다.
- 프로젝트에 설치된 Prettier 실행 파일/설정은 없어 다운로드하지 않았다. 변경 TS/TSX는 설치된 ESLint `--fix`로 검사하고 기존 스타일에 맞춰 정리했다.

## Shareable URLs
운영 기존 경로 (이번 보완 배포 전):
- 신규: `https://the-gacha-map.vercel.app/ko/shop-application`
- 기존: `https://the-gacha-map.vercel.app/ko/shop-application?shopId=<실제 매장 UUID>`

보완 구현 로컬 검증: 동일 경로에 오리진 `http://localhost:3100` 사용. 실제 외부 안내에 로컬 URL을 보내지 않는다.

## Final Checks
- 웹 타입 검사 통과, 전체 테스트 **83파일 / 691개 통과**, lint **오류 0 / 기존 경고 7개**, `git diff --check` 통과.
- API·DB·승인 RPC·기존 자동화는 변경하지 않았다. 커밋·배포하지 않았다.

## Changed Files
- `apps/web/src/app/[locale]/(main)/shop-application/page.tsx`
- `apps/web/src/app/[locale]/(main)/shop-application/shop-application-page-content.tsx`
- `apps/web/src/app/[locale]/(main)/shop-application/shop-application-page-content.test.tsx`
- `apps/web/src/components/organisms/shop-application/shop-application-link.view.tsx`
- `apps/web/src/components/organisms/shop-application/shop-application-form.tsx`
- `apps/web/src/components/organisms/shop-application/shop-application-form.view.tsx`
- `apps/web/src/components/organisms/shop-application/shop-application-form.test.tsx`
- `apps/web/src/app/api/auth/callback/route.ts`
- `apps/web/src/app/api/auth/callback/__tests__/route.test.ts`
- `apps/web/messages/{ko,en,ja,zh}.json`
- `docs/api-contracts.md` (기존 작업을 보존하고 OAuth 콜백 설명만 보완)
- `docs/plans/20261208-shop-application-links.md`

## 운영 배포 완료 — 2026-12-09
- PR: https://github.com/colin-ymh/gacha-map/pull/81 — CI Typecheck/Lint/Test 및 Vercel 프리뷰 성공 후 병합.
- 수정 커밋 `4f331ac572e3c055cce92073f793fe589a2d21be`, 운영 main 병합 커밋 `233a65f3336936cd8a5924c649ab6eb0aef22c4f`.
- 운영 배포 `dpl_E9xD5Y2oL2Cawcies4b6AJ81uujs`, `https://gacha-lrweg9xdf-gachamap.vercel.app`, production READY. `https://the-gacha-map.vercel.app` 연결 확인.
- 운영 390×844 브라우저: 공용/매장별 URL HTTP 200, 각각 신규 매장 등록 신청/매장 관리 권한 신청 제목, 로그인 진입, 가로 넘침 없음 확인.
- 카카오 로그인 버튼이 원래 운영 신청 경로와 shopId를 returnUrl에 전달하는지 브라우저 핸드오프에서 확인했다. 외부 OAuth 완료는 수행하지 않았다.
- 운영 배포의 잘못된 링크 오류 문구와 검색 입력을 격리된 브라우저 인증 응답으로 확인했다. 실제 사용자 생성·신청 제출·DB 쓰기 없이 종료하고 테스트 쿠키를 제거했다.
- 운영 환경변수, DB/마이그레이션, 승인 기준·자동화는 변경하지 않았다. 원래 develop 폴더의 관련 없는 작업은 보존했다.
