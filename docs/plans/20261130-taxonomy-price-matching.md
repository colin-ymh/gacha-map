# 내부 분류를 활용한 가격 후보 상품 매칭

## Request
한국어·일본어 이름을 별도로 추측하지 않고 기존 내부 시리즈/카테고리/승인 별칭과 상품 연결로 실제 은혼 후보를 좁힌다.

## Scope
읽기 전용 전체 카탈로그에 정규 시리즈 및 line 카테고리와 승인 별칭/관계 근거 포함, 시리즈+라인 교집합 매칭, 명시적 탄수 검증, 실제 저장 원문의 재분석, 회귀·문서화.

## Out of Scope
새 별칭 사전 하드코딩, 상품명/분류/DB/스키마/환경 변경, 블로그 재요청, 모델 호출, 자동 승인/운영 등록.

## Relevant Files
`price-catalog-snapshot.ts`, `external-prices.ts`, `price-product-candidates.ts`, `price-source-analysis.ts`, 신규 분류 데이터 검증/매칭 유틸리티, 관련 테스트·문서.

## Plan
1. `gacha_product_series/gacha_series/gacha_series_aliases`와 `gacha_product_categories/gacha_categories/gacha_category_aliases`를 읽어 최신 전체 활성 상품 스냅샷에 포함한다. 활성·병합되지 않은 시리즈, 활성 line, 승인 별칭, 허용 관계·신뢰도만 사용한다. 분류 캡처 시각·커버리지를 검증한다.
2. 본문 상품 줄에서 시리즈와 라인의 정규명/승인 별칭을 찾아 정규 ID 교집합으로 후보를 고른다. genre·origin·일반 product_type만으로 확정하지 않는다. 여러 IP를 명시하면 모두 만족하는 연결을 요구한다.
3. 명시적 탄수는 한국어/일본어/vol 숫자로 비교한다. 탄수 미기재·재판·같은 조합의 여러 상품은 임의 선택하지 않는다. 알 수 없는 조합을 시리즈 단독 후보로 되돌리지 않는다.
4. 매칭 근거에 시리즈/라인 ID와 실제 일치 표기를 보존한다. 이름 기반 경로를 호환 경로로 유지하고 분류가 없는 상품은 기존 보류 규칙을 따른다.
5. 기존 실제 원문의 은혼 6,000원 후보를 전체 최신 스냅샷으로 재분석해 10→1건인지 확인한다. 구매금액 단위/관찰일 미확정은 계속 보류한다. 전체 테스트·타입·린트.

## Verification
한/일 정규명·승인 별칭, pending/비활성/병합·낮은 신뢰도 배제, 다른 IP/라인 조합, 여러 IP 교집합, 별칭 충돌, 2/20탄, 탄수 없는 복수 상품·재판, 분류 누락 스냅샷·만료·중복, 실제 전체 카탈로그 재분석.

## Risks / Questions
카테고리만 같아도 동일 상품은 아니다. 시리즈+라인 조합이 여러 상품이면 모두 후보로 유지한다. taxonomy는 탐색/검색의 정규 관계를 재사용하고 name_parts로 새 분류를 생성하지 않는다. 관계 신뢰도 0.8 미만은 이 경로에서 제외한다. 사진 판독 성공이나 1회 가격 승인과 분리한다.

## Adversarial Review
- 은혼 상품/시리즈/라인 ID를 코드에 하드코딩하지 않는다.
- `toy_line`을 IP로 승격하지 않는다. 기존 line 축을 사용한다.
- 승인되지 않은 별칭을 섞지 않고 병합 원본 시리즈를 사용하지 않는다.
- 원문에 명시된 분류와 충돌하면 이름 점수로 다른 상품을 살려내지 않는다.
- 현재 DB에서 은혼 시리즈+네무라세타이 line의 활성 상품은 1건임을 읽기 전용으로 확인했다. 실제 전체 스냅샷에서도 같은 결과인지 독립 검증한다.

## Final Plan
기존 정규 분류를 카탈로그에서 빠짐없이 보존하고 후보 매칭에 사용한다. 새 사전/분류 변경 없이 실제 실패 사례를 해결하며 남은 승인 조건은 유지한다.

## Result
- 활성 상품 13,369건 전체에 기존 정규 시리즈/라인 관계와 승인 별칭을 포함했다. 분류 내보내기 전후 상품·시리즈·카테고리·관계·별칭 7개 테이블의 개수/최종 갱신 시각이 변하지 않았음을 확인했다. 기존 상품 내보내기의 활성 개수/갱신 시각도 현재 DB와 일치했다.
- 활성 비병합 시리즈 3,411개, 활성 상품의 시리즈 관계 7,874건·라인 관계 1,130건을 읽었다. 허용 타입/관계·신뢰도 기준을 거친 시리즈 연결 상품은 7,356건, 라인 연결 상품은 1,123건이다. 관계가 없는 상품은 삭제하지 않는다.
- 스냅샷은 각 상품의 taxonomy 및 별도 분류 캡처 시각/커버리지를 요구한다. 정규 분류가 빠진 이전 스냅샷으로 조용히 폴백하지 않는다. 새 별칭·분류·스키마는 만들거나 변경하지 않았다.
- 시리즈+라인 교집합, 다중 IP AND, 긴 이름 우선, 승인 별칭 충돌 보류, 명시 탄수 2/20·재판 구분을 구현했다. 같은 표기가 두 축에 있으면 독립적으로 명시된 IP/라인을 근거로 역할을 구분하고 축 중복 근거를 보존한다.
- 실제 원문의 은혼 네무라세타이 6,000원은 시리즈 단독 10건에서 정규 시리즈+라인 1건(`f90b1ad6-be06-4547-b7b4-cb1c8095039d`)으로 좁혀졌다. 닥터 모리키 4,000원도 1건을 유지했다. 메지루시의 양 축 중복으로 닥터 모리키가 빠지는 회귀를 함께 해결했다.
- 네트워크 fetch를 금지한 실제 CLI 재분석에서 두 상품 ID, 4,000/6,000 구매금액, 원문 해시 동일, 처리 상태 동일, 다른 매장 7,500원 제외를 assertion으로 확인했다. 원문/사진/모델 요청·운영 DB 쓰기 0회다. 단위/관찰일 미확정으로 두 건 모두 needs_review, 등록 후보는 0건이다.
- 웹 테스트 79개 파일·639건, 타입 검사 통과. 린트 오류 0건(기존 경고 7건). 상세 근거는 `docs/examples/community-automation/taxonomy-price-validation-20261130.json`.

### Changed Files
- `apps/web/scripts/collect-price-sources.ts`
- `apps/web/src/lib/community-automation/external-prices.ts`
- `apps/web/src/lib/community-automation/price-catalog-snapshot.ts`
- `apps/web/src/lib/community-automation/price-catalog-taxonomy.ts`
- `apps/web/src/lib/community-automation/price-product-candidates.ts`
- `apps/web/src/lib/community-automation/price-taxonomy-match.ts`
- `apps/web/src/lib/community-automation/price-source-analysis.ts`
- `apps/web/src/lib/community-automation/__tests__/price-taxonomy-match.test.ts`
- `apps/web/src/lib/community-automation/__tests__/price-scoped-analysis.test.ts`
- `apps/web/src/lib/community-automation/__tests__/price-collection-cli.test.ts`
- `docs/price-source-collection.md`
- `docs/examples/community-automation/taxonomy-price-validation-20261130.json`
- 이 계획 파일
