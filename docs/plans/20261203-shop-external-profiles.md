# 등록 매장의 네이버 플레이스·Instagram 프로필 연결

## Request
블로그·Instagram 게시물에서 상품/가격을 먼저 추출하는 방식보다, 우리 서비스에 등록된 매장의 네이버 매장 페이지와 Instagram 프로필을 먼저 정확히 연결하고 앱에 표시한다. 이후 이 연결을 검증된 수집 출처로 사용한다. 2026-12-03 후속 요청으로 연결 방법 조사, 기존 매장 보완 수집/연결, 신규 수집·등록 로직 개선까지 구현한다. 신규 스키마/운영 설정 적용은 구체적 검증 후 확인 절차를 따른다.

## Scope
- 대상은 기존 `shops`의 활성 매장이다. 새 매장 발굴 파이프라인과 분리한다.
- 매장별 외부 프로필 후보 발견 → 지점 동일성 검증 → 확인된 프로필 정보 수집 → 앱 정보 탭 표시 → 검증된 연결을 후속 수집기로 전달한다.
- 네이버: 확인된 플레이스 URL/ID, 매장명, 주소, 업종, 출처·확인 시각. 전화·영업시간 등은 실제 접근 가능한 출처가 확인될 때만 추가한다.
- Instagram: 계정명, 프로필 URL, 표시 이름, 소개, 웹사이트와 API로 허용되는 프로필 이미지. 계정 접근이 불가능하면 확인된 링크만 표시할 수 있다.
- 확실한 연결은 자동 처리하고 충돌/복수 지점/근거 부족만 검수한다. 후보 발견이나 API 조회 성공을 지점 검증으로 취급하지 않는다.
- 수집 단계에서 신규/미연결/변경/재확인 기한 도래 매장만 처리하고, 검증 결과·누락·호출 제한을 기록한다.

## Out of Scope
- 이번 1차 기능에서 상품·가격·실시간 재고 추출을 성공 기준으로 삼지 않는다.
- 네이버 리뷰/사진 전체 복제, 비공식 API 추측, 로그인 쿠키 복사, 접근 차단 우회, 이미지 OCR/AI는 하지 않는다.
- 외부 수집값으로 사업자/관리자가 등록한 주소·연락처·영업시간을 자동 덮어쓰지 않는다.
- 기존 상품 마스터·제보를 바꾸거나 매장을 자동 합치지 않는다.
- 신규 소비자 웹 화면 확장과 모바일 스토어 배포는 별도 범위다. 웹은 기존 유지 대상이 확인된 공용 UI만 검토한다.
- 현재 게시물 수집 예약을 이 계획 수립만으로 끄거나 변경하지 않는다. 구현 단계에서 전환·중지 여부를 구체적으로 정한다.

## Relevant Files
### Gacha Map
- `packages/shared/src/types/index.ts`: `ShopDetail`과 외부 프로필 공개 계약.
- `apps/mobile/app/shop/[id].tsx`: 정보 탭 진입점. 실제 구현 전 MVVM/Atomic Design 구성 확인.
- `apps/mobile/constants/colors.ts`, 번역 파일: 기존 색상/다국어 규칙 준수.
- `apps/web/src/app/api/shops/[id]/route.ts`: 기존 매장 상세 API 확장 또는 외부 프로필 전용 조회 계약 비교.
- `docs/api-contracts.md`, `docs/database.md`, 신규 migration/회귀 SQL.
- 기존 관리자/사업자 매장 수정·제보 경로: 외부 링크 수정/거절 재발 방지에 재사용 가능한지 확인.
### Collector
- `scripts/collect-naver.ts`: 공식 지역 검색, 후보 정규화 재사용. 현 `externalId`는 이름/주소 기반 내부 해시이며 실제 플레이스 ID가 아니다.
- `scripts/enrich-shops.ts`, `scripts/enrich-shops-extra.ts`: 기존 매장 근거 연결 재사용 가능성 확인.
- `config/instagram-sources.json`: 기존 20개 활성 계정은 초기 후보로만 이관하며 자동으로 모두 확정하지 않는다.
- `scripts/lib/instagram-graph.ts`, `scripts/lib/instagram-shop-binding.ts`: 공식 프로필 조회·주소/지점 검증 활용.
- `scripts/collect-instagram-shop-products.ts`, `.github/workflows/instagram-shop-products.yml`: 후속 단계에서 검증된 DB 연결을 입력으로 사용하도록 변경.

## Sources / Current Findings
- Notion [샵 상세 페이지 기획](https://app.notion.com/p/33d203d520db813a954cf4a09deba9a0): 정보/상품/리뷰 탭, 정보 탭의 주소·전화·영업시간·설명은 기존 요구사항이다. 2026-06-08 편집본이며 verification은 unverified다. 외부 프로필 카드와 연결 검수 규칙은 신규 요구사항으로 추가해야 한다.
- 기존 API/공유 타입에 공개 외부 프로필 계약은 없다. Instagram 게시물 조회 API는 프로필 연결 관리 기능을 대신하지 않는다.
- [네이버 공식 지역 검색](https://developers.naver.com/docs/serviceapi/search/local/local.md): 이름·분류·주소·좌표·link 등이 대상이며, `telephone`은 값을 반환하지 않는다. 결과 최대 5개, 페이지 이동 없음. 실제 플레이스 ID 필드는 제공하지 않는다. 반환 URL의 도메인/형태를 검증해야 하며 모든 link를 플레이스 URL이라고 가정하지 않는다.
- [Meta IGUser 참고](https://developers.facebook.com/docs/graph-api/reference/shadow-ig-user/): biography/name/username/website/profile_picture_url 필드가 문서화되어 있다. 실제 외부 계정의 조회 가능 범위와 접근 권한은 Business Discovery로 검증한다. 링크 검증과 API 수집 가능 여부는 별개다.
- 기존 플레이스 연결 블로그 조사 계획에는 네이버 목록 자동 접근 제한 및 미확정 ID가 기록되어 있다. 이 경로를 이미 완성된 플레이스 탐색기로 재사용하지 않는다.

## Plan
### 1. 제품 계약과 기준 데이터 확정
0. **기존 네이버 수집 결과 복원이 최우선이다.** 기존 수집은 네이버 지역 검색 API를 이미 사용하며 원본 `localSearch` 응답을 payload에 보존한다. 먼저 `shops.candidate_group_id` → 그룹 멤버 → 정규화 후보 → `raw_places.payload.localSearch`를 추적해 남아 있는 URL/주소/설명 등으로 연결을 복원한다. 이미 충분한 근거가 있는 매장을 새로 검색하지 않는다. 실제 DB에 남아 있는 원본과 연결 범위를 확인한 뒤, 누락된 매장만 신규 후보 발견 대상으로 삼는다.
1. Notion 기존 정보 탭 기획에 외부 프로필 카드·노출 조건·수정/신고·공용 계정 표시 규칙을 추가하는 안을 확정한다. 이 기획과 Penpot 확인 전에는 UI를 구현하지 않는다.
2. 등록된 활성 매장의 이름/주소/좌표와 기존 출처 URL·후보 그룹을 점검한다. 실제 컬럼/테이블은 Supabase MCP로 확인하고 기존 출처가 있으면 우선 재사용한다.
3. 지점 전용/공용 브랜드/동명 타지역/이전 매장/링크 없는 매장 등이 섞인 등록 매장 20곳을 파일럿으로 선택한다. 현재 Instagram 계정 목록 20개를 파일럿 매장 20곳으로 간주하지 않는다.
4. 기준선은 전체 대상 매장 수, 기존 링크 보유 수, 공급자별 후보/확정/보류/미발견/접근 불가 수로 보고한다.

### 2. 외부 프로필 연결 데이터와 검증
1. 논리적으로 외부 프로필 자체와 `shop_id` 연결을 분리한다. 최소한 provider, 외부 ID/정규 URL, 핸들, 공개 표시 정보, 연결 상태/범위, 근거 URL·일치 항목, 확인/수집 시각을 보존한다. 최종 테이블 수/형태는 기존 스키마와 검수 이력을 확인한 뒤 결정한다.
2. 연결 상태는 `candidate / verified / needs_review / rejected`를 기본으로 검토한다. `last_verified_at`과 재확인 기한, 조회 상태(`available / unavailable / rate_limited / auth_required`)를 독립 관리한다. 429나 500 때문에 기존 확인된 링크를 삭제하지 않는다.
3. 자동 확정은 고유한 지점 일치 근거가 있어야 한다. 예: 검증된 매장 페이지가 직접 연결한 계정 + 이름/주소 일치, 또는 고유 주소·지점명·추가 독립 근거의 일치. 검색 순위·이름 유사도·동일 건물·좌표 근접만으로 확정하지 않는다.
4. 동일 Instagram 계정의 복수 매장 연결은 허용하되 `single_shop / multi_shop / brand` 범위를 기록한다. 공용 계정은 후속 게시물에서 지점이 다시 특정되어야 한다. 같은 플레이스가 복수 활성 매장에 매칭되면 중복/오연결 검수로 보낸다.
5. 사업자 소유권 인증(`is_authorized`)과 외부 프로필 동일성 확인을 혼동하지 않는다. 프로필 연결만으로 기존 공식 인증 배지를 부여하지 않는다.
6. 관리자의 거절/수동 수정은 자동 수집이 덮어쓰거나 같은 후보를 즉시 재승인하지 못하게 한다. 주소 이전/핸들 변경은 기존 연결과 비교해 재검증한다.

### 3. Collector에서 후보 확보·프로필 수집 자동화
1. 네이버: 기존 저장 근거 → 공식 지역 검색(매장명+동네/주소) → 후보 비교 순으로 진행한다. 이름·주소 해시를 실제 플레이스 ID로 사용하지 않는다. 알려진 정규 플레이스 링크, 확인 가능한 매장 공식 출처 또는 승인된 URL 입력으로 ID를 확보한다.
2. 네이버 상세 페이지 자동 접근이 막히면 `discovery_blocked`로 기록한다. 전체 매장 자동 연결이 가능하다고 보고하지 않는다. 최초 20곳 조사에서 실제 플레이스 URL 확보율을 측정하고 부족하면 사업자/관리자 링크 입력 경로를 함께 제공한다.
3. Instagram: 확인된 네이버/매장 홈페이지의 직접 링크, 기존 후보, 사업자 입력을 우선한다. 넓은 키워드 검색은 후보 발견에만 쓴다. Link-in-bio의 모든 외부 링크를 무제한 탐색하지 않는다.
4. Business Discovery는 프로필 필드만 요청한다. 개인 계정·조회 불가 계정도 공식 링크가 별도로 검증되면 `link_only`로 표시할 수 있으나 API 정보/게시물 수집 성공으로 처리하지 않는다.
5. 요청 캐시·중복 제거·타임아웃·예산·체크포인트를 적용한다. 확인된 프로필을 매 수집마다 모두 다시 검색하지 않는다. 신규/변경/만료 매장만 갱신하고, 미발견 대상은 점차 재시도 간격을 늘린다. 유효기간은 필드별 중요도와 공식 정책을 확인해 정한다.
6. 기존 Collector 수집 단계에 연결 점검을 넣는다. 별도 일일 Codex 예약을 추가하지 않는다. 이름 없는 상품에 이미지 AI를 쓰지 않는 기존 비용 원칙을 유지한다.

### 4. 앱 정보 탭에서 실제 표시
1. 권장 MVP: 기존 기본 정보 아래 `네이버 플레이스` / `인스타그램` 카드. 링크만 저장하는 데서 끝내지 않고, 확인된 매장명/프로필명·계정명·소개·출처/확인 시각 등 확보된 정보를 앱에서 보여준다.
2. 탭하면 해당 매장 페이지/프로필로 이동한다. 링크-only 상태는 정보가 없는 이유를 과도하게 노출하지 않으며 확인된 링크만 제공한다. 아직 확인되지 않은 후보를 사용자에게 매장 계정으로 표시하지 않는다.
3. 카드에 이미지가 없거나 URL이 만료되어도 기본 아이콘으로 정상 표시한다. 사진의 표시/캐시 조건은 공급자 정책을 확인하며 무조건 다운로드·재배포하지 않는다.
4. 주소/전화/영업시간은 기존 값과 외부 근거를 구분한다. 정보가 충돌하면 외부 값을 기존 기본 정보로 자동 승격하지 않는다.
5. 연결이 없으면 빈 카드/준비중 문구를 늘어놓지 않는다. 기존 수정 제보 경로에서 공식 링크를 보낼 수 있게 하는 안을 우선 검토한다.
6. Notion 보완 → Penpot 디자인 확인 → 모바일 구현 → 메인 세션의 Penpot 동기화. 모바일/웹은 공유 타입/API/로직을 재사용하고 네이티브 UI를 웹 컴포넌트로 대체하지 않는다. 실제 모바일 빌드/스토어 배포는 별도 릴리스 절차를 따른다.

### 5. 연결된 출처 기반으로 후속 수집 전환
1. 네이버/Instagram 콘텐츠 수집기는 코드의 독립 계정 목록보다 검증된 매장-프로필 연결을 읽는다. 미확정 후보는 운영 상품/가격 자동 수집에 사용하지 않는다.
2. Instagram은 검증된 계정의 새 게시물, 블로그는 확인된 플레이스에 실제 연결된 리뷰/매장 지점 근거가 있는 글을 대상으로 한다. 플레이스 리뷰 자동 접근 제한은 별도로 해결해야 하며 프로필 연결만으로 해결됐다고 하지 않는다.
3. 계정 연결은 출처의 신뢰 근거이며 상품·가격의 정확성까지 보장하지 않는다. 공용 계정 지점 구분, 상품 동일성, 명시 가격/단위, 공지 시각 검증을 계속 적용한다.
4. 기존 상품 추출 예약은 DB 기반 연결을 소비할 준비가 된 뒤 단계적으로 전환한다. 미검증 계정의 수집은 별도 진단 모드로 구분하고 기존 증거/제보는 보존한다. 운영 예약 설정 변경 전 범위를 설명하고 확인한다.

## Verification
- 20개 파일럿 등록 매장 각각의 후보/확정/보류/미발견/차단 상태를 제시하고 연결 근거를 전수 대조한다. 파일럿 오지점 연결 0건을 배포 기준으로 삼는다. 연결률은 실제 조사 후 보고하며 100% 자동 연결을 약속하지 않는다.
- 네이버/Instagram 각각 실제 검증된 프로필이 DB→API→모바일 화면→정확한 원문 열기로 이어지는 사례를 확인한다. API 호출 또는 DB 저장만으로 기능 완료로 보고하지 않는다.
- 동명 매장, 같은 건물 다른 점포, 다중 지점, 공용 계정, 계정명 변경/삭제, 이전/폐점, 악성 URL/리다이렉트, 수동 거절 후보의 재수집을 회귀 검증한다.
- 매장 프로필 URL이 아닌 검색 URL은 별도로 구분한다. 검색 링크를 제공한다면 `네이버에서 검색`으로 표시하고 verified 플레이스와 혼용하지 않는다.
- 앱 읽기는 저장 데이터를 사용하며 화면 열기마다 외부 API를 호출하지 않는다. 누락 이미지/소개/링크·오래된 확인 시각·외부 앱 미설치·다국어·접근성을 확인한다.
- Collector 반복 실행 시 중복 연결 없음, 변경된 대상만 갱신, 한도/인증 오류 후 체크포인트 재개와 기존 승인 연결 유지 여부를 검증한다.
- 검증 지표: 활성 매장 수, 공급자별 연결률/근거/보류 사유, 링크 검증과 API 접근 가능 수, 최근 확인 수, 앱 노출 수, 잘못된 지점 연결 수, 요청 수/변경 연결 수. 게시물 수를 연결 매장 수로 보고하지 않는다.
- 구현 시 변경된 워크스페이스 테스트/타입/린트, API 계약 검증 및 dev→prod migration 검증. 현재는 계획 문서 일관성만 확인한다.

## Risks / Questions
- 신규 프로필 카드/공용 계정/수정 규칙은 현재 Notion 기획에 없다. 계획 수립은 진행하되 UI 구현 전 기획을 보완하고 Penpot을 확인해야 한다.
- 네이버 공식 지역 검색만으로 완전한 플레이스 프로필·운영시간·전화·사진·고유 ID를 모두 얻을 수 없다. 첫 파일럿에서 실제 접근 경로를 확인해야 하며, 막힌 부분은 링크 확인/입력으로 보완한다.
- 모든 Instagram 계정이 공식 API 대상은 아니다. 링크 표시와 자동 수집 가용성을 별도 상태로 유지한다.
- 첫 버전은 등록된 매장의 검증된 링크/프로필 카드부터 출시하는 안을 권장한다. 네이버 상세정보 전체 복제나 상품 가격까지 묶으면 완료 조건이 다시 불명확해진다.
- 운영 스키마/환경/예약은 이번 계획으로 변경하지 않았다. 구체적 migration과 설정 변경을 준비한 후 AGENTS.md에 따라 확인을 받는다.

## Adversarial Review
- **게시물 197건 같은 수집량만 늘어나는가?** 성공 지표를 확인된 매장 연결 수와 실제 앱 노출로 바꾼다.
- **후보를 발견하면 자동 공식 처리하는가?** 발견/동일성 검증/API 접근/앱 공개/상품 추출을 각각 검증한다.
- **네이버 ID를 구할 수 없는데 완성된 것으로 설계하는가?** 기존 externalId는 내부 해시임을 명시하고 실제 URL 확보를 독립 파일럿 게이트로 둔다.
- **주소 없는 계정이나 전 지점 공용 계정을 한 지점에 붙이는가?** 공용 관계를 허용하고 지점별 데이터는 별도 근거가 있어야 한다.
- **사람이 매번 수동으로 찾아야 하는가?** 자동 발견·검증을 기본으로 하고 최초 기준 정리 및 충돌/변경 사례만 검수한다. 확인된 연결과 거절 이력을 다음 수집에서 재사용한다.
- **연결 후 상품/가격도 자동으로 맞다고 보는가?** 매장 동일성과 상품/가격 검증은 별개다. 이후 추출은 여전히 실패/보류를 구분한다.
- **또 API만 만들고 앱에서는 아무것도 안 보이는가?** 실제 두 공급자의 프로필 카드 표시와 원문 열기를 1차 완료 조건으로 명시한다.
- **사업자 인증과 프로필 확인을 혼동하는가?** 기존 is_authorized와 별도 개념이며 배지를 자동 승격하지 않는다.
- **규칙/권한을 계획 승인으로 확대하는가?** 지금은 문서만 작성하며 기획/디자인/DB/운영/릴리스 승인 경계를 따로 유지한다.

## Final Plan
기존 등록 매장 20곳으로 실제 네이버 플레이스·Instagram 링크 확보 경로와 지점 매칭 정확도를 먼저 검증한다. 검증된 외부 프로필을 관리하는 공통 연결 구조와 Collector 자동 갱신을 만든 뒤, Notion/Penpot을 거쳐 앱 정보 탭에 실제 프로필 카드를 표시한다. 그 다음 기존 블로그·Instagram 상품 수집을 이 검증된 연결 구조에 붙인다. 1차 완료는 수집 건수나 API 구현이 아니라, 정확한 매장 프로필이 앱에서 보이고 올바른 원문으로 열리는 것이다.

## Implementation audit / revised execution plan
- Production: active shops 1743, group-linked shops 1683, Naver raw rows 782. 149 active shops have attached Naver originals, 68 of those contain Instagram links; raw Naver URLs include 319 Instagram links across all candidates. Dev has 500 active shops and no Naver raw rows, so dev tests require isolated rollback fixtures or copied public samples without synthetic production mappings.
- Attached Naver snapshots range 2026-09-13 to 2026-11-23: old URLs need freshness/revalidation, not blanket promotion. No direct Naver Place URLs were found in the 149 attached snapshots.
- Live official Naver local and web-document search probes succeeded with existing credentials. Local search resolves the correct branch but did not return a Place ID; two web-document queries returned irrelevant documents and no confirmed place URLs. Broad web-document search is not an automatic verification source.
- Build a shop/profile registry with a single current provider entry per shop, separate identity verification, link kind (exact profile versus search), lookup availability, proof/fingerprint and retry time. Preserve rejected/manual decisions and keep shared Instagram accounts branch-scoped.
- Backfill reads existing raw sources first; exact shop name + full normalized address + coordinates and fresh provider evidence allow automatic source linking. Stale/mismatched data stays held until refresh. Missing shops use bounded official Naver local queries. Naver search fallback must be labelled as search, never a confirmed Place profile.
- New shop registration and any discovered source bindings should persist atomically through a service-only RPC; missing links do not prevent shop creation and are queued by the incremental profile scan. Existing duplicate-skipped shops also receive missing-profile reconciliation.
- Instagram metadata lookup is a bounded profile-only API call with shared-account deduplication, separate from media collection. The content collector should consume verified DB profile links; this does not approve ambiguous prices or products.
- Order: pure matching/URL and lookup helpers + regression tests; private registry/atomic registration migration + SQL tests; existing-shop dry-run report; dev verification then approved production backfill; API contract; Notion addendum/Penpot before native information-tab cards.

## Reviewed implementation / rollout gate (2026-12-04)
- Public Naver search HTML was observed to contain JSON in `naver.search.ext.loc.salt.__APOLLO_STATE__`, including real Place ID, full address, coordinates and category. Parse only this embedded JSON, without evaluating scripts or calling undocumented endpoints. The exact Place home URL may return a restriction response to automated reads; do not bypass it or fabricate missing details.
- Revised query uses shop name + municipality; including the entire address initially suppressed the place section. Real read-only 20-shop pilot: 19 verified Naver links and 19 provider-listed Instagram links, 39 HTTP requests; Cacti Wangsimni station was held because no readable place section was present. No production writes yet.
- Exact same normalized address (including unit), matching branch name and <=100m coordinates are required; duplicate active-shop matches stay held. Existing provider originals prioritize work, but stale Instagram URLs are not blanket-approved.
- Proposed migration: `20261204005020_shop_external_profiles.sql`, one private table and five invoker/server-only functions. New shop + two source retry rows are atomic. Existing verified external ID changes stay held on every replay; manual/rejected decisions are protected. Public read RPC projects verified metadata only.
- Content collection consumes verified DB profile links and per-account access retry state. Only old explicitly reviewed routes remain a fallback when no registry decision exists. A registry rejection, hold or cooldown cannot be bypassed by config.
- Name/bio/website/profile-picture metadata is reused from the existing official Instagram response without a separate media request. Identity checked_at and metadata_checked_at are independent. Personal/unreadable accounts can remain valid external links with unavailable content access.
- Added profile update stage to existing six-hour workflow and shop-promotion pipeline, gated by `SHOP_PROFILE_SYNC_ENABLED`. Public Naver restrictions cannot block basic shop enrichment or existing verified Instagram collection. Requests have both a call cap and a 12-minute wall budget.
- Collector full suite: 41 files/413 tests; new/changed profile modules strict TypeScript pass. Promotion strict TypeScript passes with the existing supported options; additionally enabling noUncheckedIndexedAccess reports nine identical pre-existing group-candidates.ts errors on the baseline and changed branch. No unrelated group implementation was changed.
- Web full suite: 65 files/431 tests; web and mobile typecheck passed, web lint zero errors/seven existing warnings. UI is not implemented: Penpot overview did not respond and was cancelled; per AGENTS.md frontend design gate remains unresolved.
- Await specific schema/operational approval, then dev rollback SQL + real-public-payload verification, prod migration and bounded actual Collector backfill. Report confirmed/missing/held/blocked counts rather than asserting all 1743 shops are connected.

## Approved production rollout (2026-12-04)
- User explicitly approved dev→prod storage, existing-shop backfill, new-shop atomic source queue and automated reconciliation. Dev migration and SQL regressions passed, then 19 real public-source payloads were verified inside rollback fixtures; no fixtures remain.
- Applied production migrations 20261204005020 (registry/functions) and 20261204005022 (hidden/archived registration guard); same final semantics verified in dev first. Security advisors only flag the intentionally private table as RLS/no-policy INFO; unrelated existing findings were not changed.
- First actual Collector save: 20 attempted shops, 19 verified Naver Place links and 19 provider-listed Instagram links, one missing public place section held; 39 HTTP requests. No fixture was imported as a production mapping.
- New source queue entries have priority over historical backlog. Negative results have retry deadlines, approved/manual decisions are protected, profile identity changes cannot become approved on a second replay. Provider link ambiguity remains held even when only one of multiple matching listings has an Instagram URL.
- Final Collector suite: 41 files/414 tests; changed profile modules pass strict TypeScript including noUncheckedIndexedAccess, promotion passes supported strict options. Baseline group-candidates.ts still has nine existing errors with the extra noUncheckedIndexedAccess flag. Web suite 65 files/431 tests, web/mobile types and web lint passed (seven existing warnings).
- API and Collector publishing plus wider backfill are next. Native UI remains blocked on the Penpot design gate; do not claim app-screen completion from stored links/API alone.

## Operational outcome (2026-12-04)
- App PR #77 merged as 70595860; required Typecheck/Lint/Test passed. Production deployment is READY and the public external-profiles endpoint returns verified Naver/Instagram URLs and official Instagram metadata. Invalid shop UUID returns HTTP 400.
- Collector PR #18 merged as d09279a. Approved SHOP_PROFILE_SYNC_ENABLED=true is active in GitHub; the existing six-hour schedule and shop-promotion stages reconcile source profiles. Schedule run 47242993988 succeeded. New registration queues both providers atomically; SQL regressions cover this without inserting test shops in production.
- Actual hosted-runner validation exposed a missing-section streak reset bug. PR #19 (603a3df, merged as b11f08c) resets the streak on any readable place result, distinguishes deferred source discovery from failures, and keeps authentication/storage failures visible. All 41 test files / 415 tests and strict module TypeScript pass. A live-save verification run is 47251090383.
- Coverage snapshot during that run: 1743 active shops, 184 attempted shops, 136 verified Naver profiles, 63 verified Instagram profiles, 32 Instagram rows with official metadata. Remaining historical shops are still a backlog; no claim of complete linkage or app-screen display.
- Existing shops table remained unchanged through the initial backfill (1774 rows, fingerprint b78ecb7b20968e16145e2200b6b16026). Manual/owner decisions and evidence remain protected. Native UI remains pending Notion/Penpot design review.

## Final handoff: province alias repair
- Server-only upsert migration 20261204040401_shop_profile_address_aliases is applied in dev/prod with rollback regression tests passing. Same five functions/table; only explicit province aliases are normalized. Floors, unit numbers, branch identity and coordinates remain mandatory.
- Collector PR #20 merged as 04e73efb; 41 files/416 tests and strict module TypeScript passed. App migration-history PR #79 passed all three required CI checks and merged.
- Actual held shop 1142a8d2-f1ec-45b3-9e1a-3473f0fd77b1 was rescheduled individually, collected and saved using fresh public evidence (Place 2146271534). Public production API returns its verified profile. Instagram was not invented when no provider link existed.
- Hosted live-save run 47251090383 passed both profile/content jobs. Latest alias-enabled live-save run is 47263955284. Existing six-hour automation and promotion queues remain enabled; the historical shop backlog and native UI design work are not complete.

## Final operational checks
- Alias-enabled live-save run 47263955284 completed successfully: both profiles and content jobs passed. Profile phase saved 23 Naver links and eight Instagram links across 49 shops, then deferred remaining work after three consecutive missing public place sections (progress retained; no forced retry).
- Current verified profile counts: Naver 160, Instagram 71. Previously alias-held 70 unlinked collector rows were queued once for revalidation; manual/rejected records were untouched. This is partial historical coverage, not all 1743 active shops.
- Production deployment dpl_HD9dGZbjbbq2xSNPZQjpBVU7JtjA is READY on main d6cf93ef; the repaired real shop profile endpoint returned HTTP 200 after deployment. Shop master fingerprint remains b78ecb7b20968e16145e2200b6b16026 across 1774 rows.
- All task code is committed/pushed/merged. This original-workspace plan retains the latest operational handoff; unrelated original-workspace changes are preserved. Native UI remains pending the Notion/Penpot gate.
