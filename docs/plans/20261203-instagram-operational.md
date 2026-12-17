# Instagram 매장별 상품·가격 운영 연결

## Request
g_achacha의 팔로잉에서 확보한 매장 계정을 대상으로 실제 Instagram 게시물의 상품·가격을 Collector가 자동 수집해 서비스에서 조회하도록 연결한다. 상품명 자동 번역 완료와 구분한다.

## Scope
- 기존 Meta 앱/가챠맵 Facebook 페이지/g_achacha의 공식 연결과 기존 승인 읽기 권한 4개, 수집 토큰 발급·GitHub Secret 저장을 진행한다. 메시지 접근은 해제한다.
- 실제 Business Discovery 접근과 외부 매장의 게시물 한 건부터 검증한다. API 접근이 안 되는 경우 앱 심사/계정 유형 등 실제 차단 사유를 보고하고 우회 인증이나 쿠키 복사를 하지 않는다.
- 기존 게시물·가격 추출/지점 연결/페이지 체크포인트를 검증하고 근거 게시물·상품 공지·상태 저장용 migration과 회귀 SQL을 완성한다.
- 원문은 비공개이고, 공개 조회는 상품명·금액·단위·게시시각·원문 링크만 반환한다. 현재 재고로 확정하지 않는다.
- 새 migration은 사용자 확인 후 dev→검증→prod로 적용한다. 실제 API 저장·동일 게시물 재처리·오류 후 재개 및 실제 서비스 조회를 확인한 뒤에만 GitHub 수집 단계를 활성화한다.
- 기존 사용자/사업자 가격과 제보를 덮어쓰지 않는다. 서비스에 보이는 가격 연결 방식은 기존 계약과 Notion spec을 확인해 정한다. UI 변경이 필요한 경우 Notion→Penpot→구현 순서를 따른다.

## Out of Scope
비공식 로그인/쿠키 수집, 개인 계정 우회 조회, 가격·환율 추정, 이미지 AI/OCR, 누락 가격의 임의 생성, SNS 글/메시지 게시, 광고 집행, 기존 매장/상품 마스터 수정.

## Relevant Files
Collector: config/instagram-sources.json, scripts/collect-instagram-shop-products.ts, scripts/check-instagram-readiness.ts, scripts/lib/instagram-*.ts, tests, docs/instagram-connection.md, workflow 초안.
Gacha Map: Instagram 조회 API 초안·테스트, docs/api-contracts.md, 새 supabase/migrations 및 supabase/tests.

## Plan
1. 기존 구현·승인 범위·최신 공식 API 문서/실제 연결 화면을 확인한다.
2. Meta 약관 동의 확인 후 연결을 재개한다. 새 자산/권한이 추가되는 화면은 실제 범위를 확인한다. 토큰을 출력하거나 별도 파일에 복제하지 않는다.
3. 실제 API dry-run으로 외부 매장 접근·캡션·가격/상품/지점 연결을 확인한다. 접근되지 않은 계정을 성공 건수로 포함하지 않는다.
4. 저장 SQL을 완성하고 권한·멱등성·최신 품절 우선·잘못된 입력의 전체 롤백을 테스트한다. 스키마 변경은 적용 확인 후 수행한다.
5. 실제 원문을 dev에서 저장하고 API로 대조하며 동일 입력 재실행·체크포인트를 검증한다. prod는 검증된 범위만 적용한다.
6. 서비스 조회 연결 및 계약을 확인하고 해당 변경만 게시한다. 새 환경 변수/수집 예약 활성화 전 범위를 설명한다.
7. 실제 GitHub 수집 실행과 공개 서비스 결과를 확인해 계정/게시물/매칭/명시 가격/보류/오류를 분리 보고한다.

## Verification
- service_role/anon/authenticated 권한 분리, 비공개 원문 노출 없음, 활성 매장·상품/14일/공지 종류 필터.
- 동일 게시물의 멱등 저장, 변경된 본문·카탈로그·지점 매핑 재처리, 오래된 수집 결과의 덮어쓰기 방지.
- 여러 지점·중복 상품·가격 단위/범위·다중 가격 보류. 최신 품절 공지가 과거 입고를 가리지 않음.
- API/트랜잭션 실패 시 체크포인트 전진 없음. 인증/할당량 오류는 중단·다음 수집 재개.
- Collector 전체 테스트·변경 경로 타입 검사, 웹 API 영향 범위 테스트·타입·린트와 계약 검사.
- 실제 접근/저장/조회 성과와 fixture 결과를 별도 집계한다.

## Risks / Questions
- Meta 약관·포트폴리오 자산 연결·약 60일 토큰은 사용자가 각각 승인했고 연결과 GitHub Secret 저장을 확인했다. 추가 광고 권한이나 메시지 권한은 사용하지 않는다.
- 기존 Notion 상품 제보 기획에는 SNS 공지 노출 규칙이 없다. UI 작업은 Notion/Penpot 확인이 필요하며 백엔드 준비와 구분한다.
- 공식 API는 전문 계정만 지원한다. 실제 앱 권한/심사 수준과 계정별 접근은 토큰 발급 후 실측해야 한다.
- 사진에만 적힌 가격이나 상품명은 현재 텍스트 추출로 수집하지 않는다.
- 기존 조회 API 초안은 독립 SNS 공지 계약이다. 실제 소비자 상품 목록에 어떻게 노출하는지 확인 없이 운영 완료로 표현하지 않는다.

## Adversarial Review
- 인증이나 스키마가 없어 빈 결과인데 성공이라고 하는가? 준비/접근/저장/서비스 반영 상태를 나눠 실제 조회로 확인한다.
- 토큰을 로그/URL/리포트에 남기는가? Authorization 헤더로만 전송하고 인증 응답/원문 오류를 출력하지 않는다. GitHub Secret 외에 복제하지 않는다.
- 여러 지점 계정의 가격이 다른 매장에 붙는가? 검증된 route 또는 고유 이름+도로명 근거가 맞아야 한다.
- 게시물을 현재 재고나 사업자 직접 등록으로 위장하는가? SNS 출처·게시시각·단위를 보존하고 기존 등록을 수정하지 않는다.
- 미승인 광고 자산 연결/스키마를 과거 이름 검수 승인으로 확대하는가? 새 범위를 별도로 확인한다.

## Final Plan
먼저 Meta 공식 연결과 실제 외부 계정 접근을 해결하고, 검증된 텍스트 상품·가격만 근거와 함께 저장·서비스 조회로 연결한다. 필요한 새 자산 연결과 DB 변경 확인 외의 독립 준비 작업은 계속 진행한다. 실제 저장과 서비스 응답 검증 전에는 운영 완료로 보고하지 않는다.

## Progress — 2026-12-03
- 공식 API에서 외부 매장 실제 게시물 조회 성공, 장기 토큰 GitHub Secret 저장 확인.
- 첫 계정 조회 불가가 전체 인증 실패로 오인되지 않도록 최대 5개 점검; 전역 오류는 즉시 중단.
- Collector 37개 파일 379개 테스트 및 변경 TypeScript 검사 통과. 수동 읽기 전용 workflow로 실제 20개 계정 검증을 먼저 수행한다. 스키마 적용과 예약 활성화는 아직 하지 않았다.

## Review update
- 실제 GitHub 실행에서 Meta 500 및 `Invalid cursor`를 확인했다. 공식 Explorer에서 따옴표 커서는 실패하고 따옴표 없는 동일 커서는 다음 페이지 10건 조회에 성공했다. 커서 문자 검증 후 올바른 형식으로 전달하며 code 100 요청 오류를 계정 조회 불가와 구분한다.
- Collector 전체 37개 파일 383개 테스트와 변경 TypeScript 통과. 가챠맵 API 포함 웹 전체 64개 파일 427개 테스트, typecheck, lint(기존 warning 7개, error 0) 통과.
- migration과 롤백형 SQL 회귀 검증을 준비했다. 아직 dev/prod DDL을 실행하지 않았다. 승인 후 실행해야 SQL/RLS·실제 저장 검증이 완료된다.
- 운영 활성화 초안은 6시간마다 20~30개 승인된 매장의 최근 14일 게시물만 조회하고 인증/저장 점검을 먼저 실행한다. 명시 가격이 없으면 null, 기존 제보/가격 변경 없음.

## Live collection result
- GitHub run 47053906782: 20개 중 17개 조회, 게시물 499건/최근 179건, 확정 공지 2개, 가격 0개, 조회 불가 3개, 전역 오류 0개.
- 원문 가격이 없는 경우와 상품/지점 보류를 구분하며, 0개 가격을 가격 수집 완료로 표현하지 않는다.
- 실제 후보 별칭 `짱구는 못말려?`가 마루코 상품에 승인되어 있어 별칭 단독 매칭을 검수로 보류한다. `포켓몬스터 3`이 `3D` 상품명에 부분 매칭되는 경우도 차단한다. 기존 상품 마스터/별칭은 수정하지 않는다.
- 주소·연락 링크·일반 입고 제목이 검수 상품으로 적재되는 잡음을 제거하고 processor version을 2로 올려 다음 수집에서 자동 재처리한다.

## Approval boundary
Migration 20261203071410_instagram_shop_announcements.sql (3 private tables / 2 service-only functions) and rollback regression SQL are prepared. Web 427 tests/typecheck/lint passed (7 existing warnings). Collector 386 tests/strict TypeScript passed. Remote DDL, production writes, new public API deployment and six-hour schedule activation have not been executed. Next: explicit user approval, dev migration + rollback tests + real evidence replay, prod migration + verification, then service API and collector schedule activation. UI remains pending Notion/Penpot source requirements.

## Approved rollout / final verification order
User explicitly approved dev verification → prod storage/API/six-hour schedule. Dev uses rollback-only regression fixtures for the complete persistence contract; actual token stays only in GitHub Secrets. Real source ingestion/replay will run through the production Collector workflow after dev SQL passes, without copying credentials into another environment. Dev migration and complete rollback SQL passed; no synthetic evidence remains. This replaces the earlier direct live-token dev run, to avoid duplicating the approved token.

## Migration verification
- Dev MCP version 20261203071300 / prod version 20261203071410, same SQL/name; local CLI-created migration filename aligned to recorded prod version.
- Dev/prod rollback regression passed. Prod shops.address is NOT NULL while dev permits NULL; fixture now supplies an address in both. No real rows or schema were altered to accommodate the test.
- Security advisors: Instagram tables intentionally deny anon/authenticated, RLS enabled, service-only invoker functions. Only expected no-policy INFO for the three private tables; unrelated pre-existing findings remain outside scope.
