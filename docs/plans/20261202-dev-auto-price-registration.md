# 개발 DB 가격 자동 등록

## Request
고유 지점/상품·명시적 1회 원화·14일 내 실제 관찰일·중복/가격 충돌 없음 조건을 통과한 자료만 자동 등록한다. 최초 검증은 dev, 실행당 최대 5건이며 운영 자동 등록은 켜지 않는다.

## Scope
저장된 원문과 최신 카탈로그/대상 DB를 다시 대조하는 자동 적격성 검사, 원문/근거를 포함한 비공개 실행 감사, 원자적 dev 전용 등록 SQL 및 실행 어댑터, 실제 dev 적용/재실행 검사. 기존 admin/unknown/reported_by=null 계약을 사용한다.

## Out of Scope
승인된 개발 RPC 1개 이외의 스키마 변경, 환경/배포 변경, prod 쓰기·정기 작업 활성화, 가상 사용자·후기·좋아요, 기존 가격 덮어쓰기, 사진의 추정값 자동 승인, 새 매장 자동 생성.

## Relevant Files
신규 dev-price-registration.ts와 회귀 테스트, collect-price-sources.ts, price-source-collection.md, 이 계획서.

## Plan
1. 기존 원문/카탈로그/분석/등록 계약을 확인한다.
2. 원문에서 고유 상품의 정식명/승인 별칭과 가격이 같은 줄에 있고 동일 매장 구간에 날짜가 명시된 경우만 자동 승인한다. 여러 날짜/지점/상품/금액·광고·사진만의 후보는 검수로 남긴다.
3. 최대 5건을 기존 등록 함수와 별개로 선별하고 실행 전에 근거와 결정/보류 이유를 저장한다.
4. DB 트랜잭션에서 활성 지점/상품, 이름/주소, 관찰일 만료, 중복/기존 가격을 재검사한다. 기존 등록은 수정하지 않고 skip한다. 고정 dev ref를 실행 어댑터에서 검사한다.
5. 메인 세션 Supabase MCP로 실제 dev SQL을 실행·조회하고 재실행 중복 방지를 확인한다. 테스트 전용 SQL 검증은 rollback으로 영속 데이터를 남기지 않는다. 실제 적격 신규 자료가 없으면 0건을 그대로 보고한다.
6. 전체 웹 타입/린트/테스트 및 변경 파일 확인.

## Verification
단위·상품·주소·관찰일·오래된/미래 날짜·다중 날짜·광고·다른 구간·프로젝트·실행 상한·SQL 인젝션·기존 데이터 보호·동시 재실행을 검증한다. 실제 DB 쓰기/미삽입/rollback 검증을 구분한다.

## Risks / Questions
사진 단독 근거는 자동 승인 범위에서 제외하고 기존 vision 검수로 남긴다. 출처는 기존처럼 비공개 실행 감사에 보존하며 DB 스키마를 새로 만들지 않는다. 지속 무인 실행과 DB에 출처 저장을 도입하려면 별도 저장/운영 계약이 필요하다.

## Adversarial Review
모델/analysis의 approved 플래그를 신뢰하지 않고 원문에서 다시 계산한다. 새 방문일을 만들지 않는다. 정확한 상품명 없는 taxonomy 후보를 자동 가격 승인으로 승격하지 않는다. dev용 SQL과 prod 자동실행을 분리한다. 실행 전 감사 저장 실패 시 SQL을 호출하지 않는다. DB 결과 실패/미확인은 성공으로 표시하지 않는다.

## Final Plan
기존 테이블/컬럼을 유지하고 보수적인 텍스트 근거 경로부터 자동 등록한다. 원자적인 무인 실행을 위한 dev 전용 함수 1개를 제안하고, 설치는 스키마 승인 후 메인 세션에서 진행한다. 실행 어댑터는 dev ref 및 감사 파일을 필수로 한다. 준비만 끝낸 것을 실제 등록 성공으로 보고하지 않는다.

## Implementation Review / Revised Final Plan
영속적인 무인 CLI 등록을 원자적으로 연결하려면 DB 함수 1개가 필요하다. 기존 REST insert의 사전 조회만으로는 동시 실행 중복을 막을 수 없어 dev 전용 RPC 쓰기 어댑터를 추가했다. 테이블/컬럼 변경은 없지만 함수 추가도 스키마 변경이므로 AGENTS.md에 따라 승인 전 설치/마이그레이션 생성은 하지 않았다. 검토용 SQL은 docs/proposals/20261202-dev-auto-price-rpc.md에 보존한다.

기본 register-dev는 dry-run이다. 승인 후 run --register-dev yes로 전체 카탈로그/매장/기존 가격 GET 갱신→수집→재분석→최대 5건 RPC 등록을 한 명령으로 실행한다. 기본 run의 읽기 전용 동작은 유지한다. 부분 수집 실패 시 등록 단계를 실행하지 않는다.

## Actual Verification
- 실제 저장 원문 36건과 최신 dev 활성 상품 10,100건(전체 페이지/전후 manifest 42 GET 요청) 대조: 적격 신규 0건, 사유 64개. 원문/사진 재요청과 모델 호출 없음. CLI dry-run 실행 확인.
- 합성 자료로 생성한 동일 등록 SQL 및 제안 RPC 본문을 dev 트랜잭션에서 실행했다. INSERT 1건→동일 배치 재실행 skipped·중복 없음 assertion 확인 후 rollback했다. 새 테스트 행 잔존 0건.
- 기존 슈가버니즈 4,000원에 다른 금액을 입력한 배치는 existing_registration으로 제외됐고 기존 가격 및 created_at/updated_at 불변을 assertion으로 확인했다.
- public.register_dev_auto_prices 설치 개수 0건, 스키마/환경/배포/prod 변경 없음. 실제 RPC HTTP 호출과 지속적인 자동 등록 활성화는 승인 이후 검증 대상이다.
- 최종 웹 전체 82파일/671테스트, 타입 검사 통과. 전체 린트 오류 0개/기존 경고 7개, 변경 TS 파일 개별 ESLint 및 공백 검사 통과. 신규 자동 등록 회귀 19개 포함. UI 변경 없음.

## Approval / Application Plan
사용자 `ㄱㄱ`로 위 RPC 1개의 개발 DB 설치를 승인했다. 메인 세션 Supabase MCP로 dev에만 적용한다. 실제 함수의 service_role 실행/anon·authenticated 거절, 삽입/재실행/기존 가격 보호를 rollback 검증하고, 기존 키를 사용한 CLI HTTP RPC 호출까지 확인한다. 실제 적격 신규 가격이 없으면 등록 수는 0건으로 보고한다. 운영 적용 및 예약 실행은 승인 범위 밖이다.

## Approved Application Result
- dev migration 20261202064801_dev_auto_price_registration 적용 성공. 로컬 CLI가 없어서 MCP에서 생성한 버전을 이력에서 읽어 동일 이름의 migration 파일에 보존했다. 함수 1개 및 해당 실행 권한만 추가했다.
- 실제 설치 함수의 service_role INSERT/재실행 skip/기존 가격 불변 assertion 통과. anon/authenticated 호출은 insufficient_privilege로 거절됐다. 함수는 SECURITY INVOKER, 고정 search_path다.
- supabase/tests/dev_auto_price_registration_regression.sql 실제 실행 통과. 최대 5건 제한 포함, 합성 데이터는 rollback했고 잔존 0건을 확인했다.
- 실제 CLI register-dev --apply-dev yes HTTP RPC 성공: inserted=0, skipped=0, 감사 auto-price-e4b49ff0-9390-4ebf-9e12-6135b9428b9a.json completed. 원문 36건의 적격 신규가 없어 가격을 강제로 추가하지 않았다.
- 보안 advisory 전후 비교 신규 지적 0개. 운영 DB/환경/배포/자동 실행 일정 변경 없음. 개발 전용 migration의 운영 적용은 미승인 상태다.
