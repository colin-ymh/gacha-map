# 매장 구간별 상품·가격·사진 연결

## Request
최신 상품 카탈로그를 사용하고, 글을 매장별로 나눈 뒤 각 구간 안에서 상품명·괄호 구매금액·사진을 연결한다. 실제 실패 원문으로 수정 전후를 검증한다.

## Scope
읽기 전용 최신 전체 상품 스냅샷 및 검증, 매장/사진의 본문 위치 보존, 매장 구간 분리, 괄호 구매금액 추출, 구간 안의 카탈로그 후보 검색, 근접 사진 근거, 실제 저장 원문의 오프라인 재분석.

## Out of Scope
블로그 원문 재요청, 유료 모델 재호출, 플레이스 차단 우회, DB/스키마/환경/배포 변경, 구매금액의 1회 가격 자동 승격, 자동 검수·운영 등록.

## Relevant Files
`source-reader.ts`, `price-source-analysis.ts`, 신규 카탈로그/구간/상품 후보 유틸리티, `collect-price-sources.ts`, 관련 회귀·운영 문서·실제 검증 기록.

## Plan
1. 현재 활성 상품 전체를 Supabase MCP 읽기 전용으로 받아 개수·ID 중복·캡처 시각·페이지 완전성을 검증한다. CLI에 24시간 이내 스냅샷 계약을 적용한다. 기존 배열 파서는 순수 함수 호환용으로 유지한다. 16자리 키는 임의로 JAN13으로 변환하지 않는다.
2. 원문 파서가 네이버 지도/사진의 본문 위치를 보존한다. 캐시를 가진 실제 원문은 저장 HTML만 재파싱한다.
3. 지도에 나온 모든 매장의 제목/이름·주소와 번호 제목 경계를 사용해 본문을 구간으로 나눈다. 대상 밖 매장의 가격은 대상 후보에서 제외한다. 위치 정보가 없는 여러 매장 글은 추정하지 않고 보류한다.
4. 해당 구간의 상품 구매 목록에서 `(4,000)` 같은 표기를 구매금액 후보로 읽는다. 숫자뿐인 괄호·연도·수량·엔화·다른 매장·여러 상품 합계는 확정하지 않는다. 상품 후보는 해당 가격 줄에서 검색하고 다른 가격 줄의 상품을 끌어오지 않는다.
5. 근처 사진은 같은 구간에 속하는 것만 연결하고 사진 URL·거리를 남긴다. 근접성은 사진에서 상품/JAN을 판독했다는 근거가 아니다.
6. 실제 원문에 최신 전체 카탈로그로 재실행하여 쿄우마 4,000/6,000 구매금액과 상품 후보를 확인한다. 기존 다른 매장의 7,500원 혼입이 없어야 한다. 전체 웹 테스트·타입·린트도 검증한다.

## Verification
실제 실패 원문의 전후 비교와 근거 해시, 최신/누락/과거 카탈로그, 다중 매장·매장 이름 재등장·상점 없는 번호 제목·다른 탄수·모호한 상품·괄호 금액/수량/연도·사진 경계 회귀. CLI 입력 검증 및 기존 처리 이력 유지.

## Risks / Questions
완전한 상품명 대신 줄임말이 쓰인다. 후보 검색은 자동 승인과 다르며 여러 후보/탄수 부재는 그대로 보류한다. 검색 별칭도 출처와 상태를 확인한 데이터만 사용한다. 사진 근접 연결은 실제 상품 일치 확인을 대신하지 않는다. 실제 구매금액이 세트·할인·여러 회 합계인지 알 수 없으면 unit=unknown이다.

## Adversarial Review
- 예제 상품 2건만 카탈로그에 끼워 넣거나 결과를 맞추기 위한 상품별 별칭을 만들지 않는다.
- 사진 URL 배열의 순서를 매장 연결 근거로 추정하지 않는다. 본문 위치가 없으면 사진 연결은 보류한다.
- 본문 끝에 덧붙인 지도 메타데이터는 원래 본문 구간으로 취급하지 않는다.
- 카탈로그 최신·전체 여부와 JAN 누락을 별도로 보고한다. 체크섬이 맞지 않거나 16자리인 키를 유효 JAN이라고 표시하지 않는다.
- 재분석은 명시적 오프라인 작업으로 별도 결과에 보존하며 처리 이력을 초기화하지 않는다.

## Final Plan
단위가 불명확해도 검수용 구매금액·상품 후보를 매장 구간에 정확히 연결한다. 최신 전체 카탈로그와 실제 저장 자료로 결과를 검증하고, 등록 가능 여부는 분리한다.

## Result
- Supabase MCP로 활성 상품 13,369건 전체를 ID순 페이지로 읽었다. 페이지별 개수·ID 중복과 내보내기 전후 전체 개수/최종 갱신 시각 일치를 확인했다. 카탈로그는 유효 JAN 1,665건과 미지원 코드 보유 1,161건을 구분한다. 16자리 코드를 임의 변환하지 않았다.
- CLI catalog/분석/사진 판독/등록 준비에서 24시간 이내 전체 스냅샷을 검증한다. 한 글자 상품도 누락하지 않으며 순수 배열 파서는 유지했다. 명시적 reanalyze는 별도 파일을 저장하고 기존 분석·처리 상태를 보존한다.
- 원문에 사진/지도 위치와 본문 길이를 보존하고 모든 매장/번호 제목을 구간 경계로 사용한다. 다른 매장·미확인 다음 매장·덧붙인 지도 정보가 대상 가격에 혼입되지 않는다. 사진은 같은 구간의 가장 가까운 가격에만 연결하며 productConfirmed=false다.
- 실제 저장 원문 `https://blog.naver.com/gneoyoesmil/224497282039`의 본문 해시를 유지한 채 재파싱·재분석했다. 원문/사진/모델 요청 0회, 운영 DB 쓰기 0회다.
- 이전에는 다른 매장의 7,500원만 후보였지만 현재는 쿄우마 LC타워점의 4,000원/6,000원 구매금액 2건을 추출하고 7,500원을 제외했다. 닥터 모리키는 최신 전체 카탈로그에서 이름 토큰 후보 1건으로 좁혔고 같은 구간의 실제 기계 사진 1장을 근접 근거로 연결했다.
- 은혼은 마스터의 한국어명이 시리즈명뿐이므로 후보 10건을 유지한다. 둘 다 원화 추정·1회 단위 불명·관찰일 부재로 needs_review이며 등록 후보는 0건이다. 사진 판독 완료나 자동 등록 성공으로 보고하지 않는다.
- 웹 테스트 78개 파일·628건, 타입 검사 통과. 린트 오류 0건(기존 경고 7건), diff 공백 검사 통과. 설치된 포매터가 없어 추가 설치하지 않았다.
- 실제 전후 검증: `docs/examples/community-automation/shop-scoped-price-validation-20261130.json`.

### Changed Files
- `apps/web/scripts/collect-price-sources.ts`
- `apps/web/src/lib/community-automation/external-prices.ts`
- `apps/web/src/lib/community-automation/price-catalog-snapshot.ts`
- `apps/web/src/lib/community-automation/price-collection-store.ts`
- `apps/web/src/lib/community-automation/price-source-analysis.ts`
- `apps/web/src/lib/community-automation/price-source-sections.ts`
- `apps/web/src/lib/community-automation/price-product-candidates.ts`
- `apps/web/src/lib/community-automation/source-reader.ts`
- `apps/web/src/lib/community-automation/__tests__/price-scoped-analysis.test.ts`
- `apps/web/src/lib/community-automation/__tests__/price-collection-cli.test.ts`
- `docs/price-source-collection.md`
- `docs/examples/community-automation/shop-scoped-price-validation-20261130.json`
- 이 계획 파일
