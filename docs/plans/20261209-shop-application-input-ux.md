# 신청 매장 검색 및 모바일 입력 보완

## Request
기존 매장 후보가 늦게 표시되고 모바일 키보드 입력 시 화면이 확대되는 불편을 줄인다.

## Scope
웹 신청·링크 복구 검색의 대기를 300ms에서 150ms로 줄이고 검색 대기/요청 상태를 표시한다. 신청 화면의 모바일 input/textarea를 기존 본문 토큰 17px로 조정한다.

## Out of Scope
DB·서버 후보 검색/검증 계약·로그인·승인·자동화, 앱의 검색 지연 기본값, 다른 웹 화면 스타일, viewport 확대 차단.

## Relevant Files
Notion 사업자 샵 등록 기획 `36c203d520db8164945eeb078feb1382`와 Penpot 서비스 UI 기존 후보 보드(앞선 작업에서 확인). `useShopApplicationCandidates.ts`, 웹 신청 폼/링크 뷰/4개 메시지와 관련 테스트.

## Plan
1. 기존 공유 훅의 기본 대기는 유지하고 웹 호출에만 150ms를 지정한다.
2. 현재 검색어가 아직 응답되지 않았음을 반환하고 폼의 기존 후보 패널에 즉시 검색 중 상태를 표시한다. IME 조합 중·짧은 입력·비활성 상태에는 검색하지 않는다.
3. 신청 폼과 복구 검색 뷰에 한해 모바일 입력 글자를 본문 토큰으로 조정한다. PC 스타일과 viewport는 유지한다.
4. 지연된 이전 응답 무시·취소·재시도 및 웹/앱 타입 호환을 확인한다. Penpot에 변경된 상태를 동기화한다.

## Verification
훅의 fake timer 테스트로 웹 지연·모바일 기본값·로딩·오래된 응답 무시 확인. 웹 타입/lint/전체 테스트와 모바일 타입 검사. 390px 브라우저에서 검색 중→결과 전환, 입력/textarea 17px 및 viewport 확대 허용 확인. iOS 실기기의 키보드 자동 확대는 실기기 미검증으로 구분한다.

## Risks / Questions
서버·네트워크 지연까지 150ms로 보장하지 않는다. 입력 크기 보정은 iOS 자동 확대 방지 조건이며 실제 Safari 키보드 재현은 실기기가 필요하다.

## Adversarial Review
공유 훅 기본값을 바꾸면 앱 동작이 달라진다. 선택형 인자와 웹에서만 전달해 범위를 제한한다. 늦은 이전 검색 결과를 새 검색어에 노출하지 않는다. 확대 자체를 막는 viewport 설정은 사용하지 않는다.

## Final Plan
기존 조회/승인 흐름은 유지하고 웹 검색 반응과 모바일 폼 글자 크기만 보완한다.

## Verification Results
- 원래 작업 폴더: 웹 694개 테스트, 웹·앱 타입 검사 성공. lint 오류 0/기존 경고 7개.
- 운영 main에서 분리한 배포 소스: 웹 테스트 67파일/451개, 타입 검사 성공, lint 오류 0/기존 경고 7개.
- 390px Chromium + 격리 인증/700ms 지연 응답에서 로딩 안내 약 20ms, 요청 시작 약 170ms 확인(서버 실제 지연 측정 아님). 모든 텍스트 입력·textarea 17px, PC 입력 14px 유지. 복구 검색에도 로딩·17px 적용. viewport 확대 제한 없음, 가로 넘침 없음.
- iOS Safari 실기기 키보드 자동 확대는 미검증. DB 쓰기와 신청 제출 없이 확인.
- Penpot 기존 웹 폼 입력 크기와 검색 중 상태·구현 캡처 동기화.

## Production Release
- PR https://github.com/colin-ymh/gacha-map/pull/82 — CI Typecheck/Lint/Test와 Vercel 프리뷰 성공 후 병합.
- 변경 커밋 `c440e403948df7f5228c6e9b5d79918fa369721d`, 운영 main `c33b9453d79015050a50b8c9866aba56d02721a6`.
- Vercel `dpl_9xxA48VPPZmYta6r9AMyypE3QHR8` production READY, 정식 도메인 연결 확인.
- 운영 390px 브라우저에서 격리 인증·후보 응답으로 17px 입력/textarea 및 검색 중 표시를 확인했다. viewport `width=device-width, initial-scale=1` 유지. 운영 신청·사용자 생성 없이 종료하고 테스트 쿠키 제거.
