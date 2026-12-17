# 블로그 가격 수집 CLI

현재 기본 `run`은 **최신 상품/내부 분류 갱신 → 새 글 발견 → 원문 저장 → 지도 연결 확인 → 상품/금액 분석 → 영속 검수 대기열**을 한 번에 실행한다. 명시적인 본문 근거 조건을 통과한 가격은 선택적으로 개발 DB에 자동 등록할 수 있다. 개발 RPC 설치 및 실제 CLI HTTP 호출을 확인했다. 정기 실행 주기는 미정이며 예약 실행은 없다. `vision`에서만 이미지 다운로드와 유료 모델 호출이 발생한다. 사용자 계정 기반의 기존 `community-automation.ts apply`와 별개다.

## 개발 자동 등록 (개발 RPC 설치 완료)

`register-dev`는 저장 본문을 다시 분석해 고유 지점/정식 상품명 또는 기존 승인 별칭/동일 줄의 1회 원화 가격/동일 지점 구간의 단일 실제 관찰일을 검사한다. 관찰일 14일 이내, 비광고, 비활성/중복/가격 충돌 없음 조건을 모두 통과해야 한다. 사람이 검수했다고 표시하지 않고 automatic:explicit-text-v1 규칙 통과로 기록한다. 사진 단독 판독, 탄수 미확정, 구매 총액, 게시일만 있는 후보는 자동 승인하지 않는다. 실행당 최대 5건이며 기존 사용자/사업자/관리자 가격을 수정하지 않는다.

```sh
# 기본은 DB 쓰기가 없는 dry-run. snapshot은 projectRef와 capturedAt을 포함하는 1시간 이내 개발 현황이다.
node --import tsx scripts/collect-price-sources.ts register-dev \
  --input 대상.json --catalog 최신카탈로그.json --snapshot 개발매장현황.json \
  --output .local/price-collection --project-ref epcsyfirxeqzjfnltcai

# 수집/카탈로그 갱신부터 적격 가격 개발 등록까지 한 명령
node --import tsx scripts/collect-price-sources.ts run \
  --input 대상.json --output .local/price-collection \
  --project-ref epcsyfirxeqzjfnltcai --register-dev yes
```

`register-dev --apply-dev yes`는 저장된 자료만 개발 RPC로 등록한다. run --register-dev yes는 수집이 completed인 경우에만 매장/기존 가격 현황을 GET으로 갱신하고 자동 적격성 검사를 거쳐 RPC를 호출한다. prod ref나 URL은 쓰기 클라이언트 생성 전에 거절한다. 카탈로그/스냅샷/원문 검증이 실패하면 등록하지 않는다. 기본 run에는 DB 쓰기가 없다.

쓰기 권한은 기존 서버 키를 실행 프로세스에서만 재사용하고 파일을 수정/복제하지 않는다. public.register_dev_auto_prices(jsonb)는 [승인·적용 기록](proposals/20261202-dev-auto-price-rpc.md)에 따라 dev에만 설치했다. 함수는 service_role만 호출하고, 트랜잭션에서 활성 상태·지점 이름/주소·관찰일 만료·기존 가격을 재검사한다. 짧은 테이블 잠금으로 동시 실행의 중복 삽입을 막는다. source=admin, availability_status=unknown, reported_by=null로만 신규 등록한다.

`auto-price-<batch UUID>.json`에 실행 전 pending 상태와 원문 URL·본문 해시·상품/금액/확인일 인용·SQL 해시를 보존한다. 결과 수/ID/상태 확인 후 completed, 통신/DB/결과 불명은 failed_or_unconfirmed다. 완료 감사 저장에 실패해도 DB 변경을 되돌렸다고 주장하지 않는다. 재실행은 고정 상품/매장 등록 ID와 DB 중복 검사로 보호한다. 원문 전체는 기존 비공개 저장소를 유지한다. RPC 설치 또는 이 명령 추가는 예약 작업 활성화를 의미하지 않는다.

## 고정 저장 위치

`apps/web`에서 실행한다. 모든 명령에 동일한 `--output` 경로를 전달한다. 예제 경로 `.local/price-collection`은 gitignore되어 있으며 원문·출처 목록·처리 이력을 비공개 파일로 보관한다. 파일은 0600, 디렉터리는 0700이다. 임시 디렉터리를 정기 실행용 상태 저장소로 사용하지 않는다.

수집기는 환경 파일을 자동으로 읽거나 수정하지 않는다. 기본 `discover --mode place`는 플레이스별 리뷰 목록 입력을 사용하며 네트워크 요청이 없다. 보조 검색 `all/new/sources`는 기존 네이버 검색 자격증명, `vision`은 기존 OpenAI 키와 명시적 모델이 로드된 프로세스가 필요하다. 통합 `run`과 개발 등록의 자격증명은 각 절을 참고한다. 나머지 로컬 분석 명령은 자격증명 없이 동작한다.

## 통합 수집 실행

`run`은 최신 전체 상품·내부 시리즈/라인·승인 별칭 GET 조회 → 활성 매장 확인 → 새 글 발견 → 원문 저장 → 본문 지도 연결 검증 → 상품/가격 분석 → 검수 대기열 저장을 한 번에 수행한다. 기본 `run`은 DB 쓰기와 모델 호출이 없다. 기존 Supabase 및 네이버 검색 자격증명을 실행 프로세스에 로드해야 하며, `--project-ref`와 연결 URL이 다르면 중단한다. 환경 파일을 자동으로 읽지 않는다.

```sh
# apps/web에서 실행. 자격증명은 기존 실행 환경에서 제공한다.
node --import tsx scripts/collect-price-sources.ts run \
  --input ../../docs/examples/community-automation/west-seoul-price-targets.json \
  --output .local/price-collection/prod \
  --project-ref llawvidldrjjqwdbgfxh --limit 3
```

`run`의 기본 모드는 `verified-search`다. 공식 검색에서 발견한 글의 본문 지도 이름·주소 및 알려진 플레이스 ID를 대조한다. 지도 연결이 없거나 다른 지점이면 상품 분석으로 넘기지 않고 보류한다. 이 경로는 플레이스 리뷰 목록 직접 수집이 아니다. `run --mode place --place-reviews 목록.json`은 확보한 플레이스 목록을 사용하며 같은 검증/분석 경로를 따른다. 개별 `discover` 명령의 기본값은 기존처럼 `place`다.

프로젝트별로 고정된 출력 디렉터리를 사용한다. 프로젝트 연결 정보와 잠금으로 다른 DB의 이력 혼용 및 동시 실행을 막는다. 매번 카탈로그를 갱신하지만 처리 완료 원문은 다시 요청하지 않는다. 실패 원문만 기존 누적 2회 한도 안에서 재시도한다. 분석 후 대기열 저장 전에 중단된 경우 저장된 분석으로 대기열을 복구한다. 기존 검수 상태는 보존한다.

`run-<UUID>.json`과 `run-latest.json`은 단계·조회 상품 수·검색/원문/분석/후보/보류 건수·실패 사유를 기록한다. `review-queue.json`은 안정적인 후보 ID와 `needs_review/approved/rejected` 상태를 보존한다. 일부 원문 실패는 `partial`, 카탈로그 갱신 실패 등은 `failed`이며 CLI 종료 코드는 1이다. 실패 시 이전 카탈로그로 대신 진행하지 않는다.

이 명령의 구현과 예약 실행 활성화는 별개다. 실행 주기는 미정이며 현재 예약 작업은 없다. 상품 후보가 하나여도 1회 가격·실제 관찰일 확인을 대신하지 않는다.

### 무인 실행의 실패 처리와 기존 환경 재사용

- DB 읽기 자격증명은 전용 `COMMUNITY_SUPABASE_URL/COMMUNITY_SUPABASE_SERVICE_ROLE_KEY`, 기존 collector의 `SUPABASE_URL/SUPABASE_SECRET_KEY`, 웹의 `NEXT_PUBLIC_SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY` 순으로 같은 이름 공간의 쌍을 사용한다. anon 키만으로 전체 정규 관계를 읽었다고 간주하지 않는다. 기본 DB 리더는 지정 프로젝트 `/rest/v1/` GET만 허용하고 실행당 250요청을 넘으면 중단한다.
- 정상 검색 32개 질의(현재 16개 대상), 재시도 포함 최대 40요청이다. 429/5xx/네트워크 일시 오류는 한 번만 재시도한다. 일부 검색이 실패해도 성공한 결과는 처리하고 partial/실패 코드를 남긴다. 인증 실패는 즉시 중단한다. 원시 SDK 오류나 비밀값은 기록하지 않는다.
- 처음 운영 저장소를 만들 때 기존 state와 원문/분석/실패 파일을 이어받아 이미 처리한 글을 재요청하지 않았다. 다른 환경의 프로젝트 바인딩·카탈로그·검수 대기열은 복사하지 않았다. 새 출처는 지도 연결과 단일 상품 후보가 있을 때만 추적하고 기존 수동 추적 대상은 확대하지 않는다. 추적은 검수 승인이 아니다.

다음은 실제 검증한 운영 **읽기 전용** 실행 명령이다. 환경 파일을 프로세스에만 로드하고 수정하거나 키를 새 파일에 복제하지 않는다. `--register-dev`는 넣지 않는다.

```sh
node --env-file=/Users/colin/Git/gacha-map/.env.local \
  --env-file=/Users/colin/Git/gacha-collector/.env --import tsx \
  scripts/collect-price-sources.ts run \
  --input ../../docs/examples/community-automation/west-seoul-price-targets.json \
  --output .local/price-collection/prod \
  --project-ref llawvidldrjjqwdbgfxh --limit 20
```

2026-12-02 실제 운영 읽기 전용 실행에서 상품 13,369건을 직접 갱신하고 새 글 1건을 읽어 지도 불일치로 보류했다. 같은 명령의 반복 실행은 기존 처리 글 38건 제외·본문 0요청·대기열 추가 0건이었다. [실제 온라인 실행](examples/community-automation/price-pipeline-live-validation-20261202.json)과 [실제 저장 원문을 새 글 처리 경로로 재생한 검증](examples/community-automation/price-pipeline-real-replay-20261202.json)을 구분했다. 후자는 두 상품이 검수 대기열까지 자동 연결됐지만 신규 온라인 수집 성공 건수는 아니다.

## 최신 전체 상품 카탈로그

CLI의 `analyze`·`reanalyze`·`vision`·`prepare`는 **24시간 이내의 전체 활성 상품 스냅샷**을 요구한다. `run`은 이 스냅샷을 직접 갱신한다. 예전 상품 배열 파일만 전달하면 중단한다. 카탈로그를 일부 상품만 보충한 파일로 바꾸지 않는다. 순수 유틸리티 `parsePriceCatalog`의 배열 인터페이스는 유지한다.

개별 `catalog` 명령을 사용할 때는 메인 세션에서 Supabase MCP로 활성 상품을 ID순으로 빠짐없이 읽고, 내보내기 전후 개수/갱신 시각과 페이지별 개수/ID 중복을 확인한다. 내보내기는 `{version:1, source:"supabase_active_products", capturedAt:"ISO 시각", taxonomyCapturedAt:"ISO 시각", total:N, rows:[...]}` 구조이며 행의 `id/name/name_ko/name_ja/status/jan_code/name_parts/taxonomy`를 포함한다. `catalog` 명령은 DB에 연결하지 않고 이 내보내기만 변환한다. 입력 메타데이터가 DB의 실제 전체 상태를 증명하지 않으므로 내보내기 작업의 완전성 확인도 필요하다. 통합 `run`은 같은 무결성 검사를 포함한 GET 전용 리더로 카탈로그를 직접 갱신한다.

```sh
pnpm exec tsx scripts/collect-price-sources.ts catalog \
  --input /private/path/latest-active-product-export.json \
  --output .local/price-collection

pnpm exec tsx scripts/collect-price-sources.ts analyze \
  --output .local/price-collection \
  --catalog .local/price-collection/catalog-snapshot.json
```

스냅샷은 한국어·원어·시리즈·유효 JAN을 보존하며 전체 개수·중복 ID·활성 상태·최신 시각을 검증한다. 한 글자 상품도 누락하지 않지만 짧고 일반적인 이름으로 자동 연결하지 않는다. JAN 체크섬이 맞지 않거나 16자리인 상품 키는 `janCodes`에 넣지 않고 `coverage.unsupportedJanProducts`에 집계한다. 특히 Bandai 16자리 상품 키를 임의로 13자리로 자르지 않는다. 2026-11-30 실제 전체 스냅샷 13,369건 중 유효 JAN 보유는 1,665건, 지원하지 않는 코드 보유는 1,161건이었다. 미지원 코드 보유 상품도 상품 목록에서는 제외하지 않는다.

### 기존 내부 분류 포함

- 시리즈는 `gacha_product_series → gacha_series`, 제품 계열은 `gacha_product_categories → gacha_categories(category_type=line)`의 기존 관계를 사용한다. 각 엔티티의 한국어/일본어/영어 정규명과 해당 alias 테이블의 `approved` 별칭을 포함한다. `name_parts`에서 새 정규 분류를 만들지 않는다.
- 각 원본 행의 `taxonomy`는 `{series:[...],lines:[...]}`다. 원본 분류에는 `id/name_ko/name_ja/name_en/status/relation_type/confidence/source/aliases:[{alias,status}]`를 포함한다. 시리즈에는 `kind/merged_into_id`, 라인에는 `category_type`도 포함한다. 연결이 없는 상품은 빈 배열을 명시한다. 모든 상품에 이 필드가 있어야 한다.
- 활성·병합되지 않은 시리즈의 primary/collaboration 관계와 활성 line의 line 관계 중 신뢰도 0.8 이상만 투영한다. toy_line 시리즈, 비활성 항목, 병합 원본, genre/origin/product_type, 미승인 별칭은 이 매칭 축에서 제외한다. 스냅샷에는 분류 캡처 시각과 시리즈/라인 연결 상품 수를 보존하고 다시 검사한다. **분류가 없는 이전 스냅샷은 최신이라도 재내보내기가 필요하다.**
- 2026-11-30 전체 활성 상품 13,369건 중 이 기준을 통과한 시리즈 연결 상품은 7,356건, 라인 연결 상품은 1,123건이었다. 정규 관계가 없는 상품을 삭제하거나 전체 상품이 분류됐다고 표시하지 않는다.

## 플레이스 연결 리뷰 우선

기본 `discover`는 `place` 모드다. 확인한 매장의 플레이스 ID와 해당 매장의 블로그 리뷰 목록을 사용한다. 제목의 매장명·가격 키워드로 다시 필터링하지 않는다. 해당 매장과 연결된 일상 제목의 방문 글도 큐에 들어간다. 여러 매장을 소개한 글은 URL 하나로 합치고 모든 연결 매장을 보존한다. 연결된 글이라도 상품·가격이 그 매장의 것인지는 별도 검수해야 한다.

**현재 목록 자동 다운로드는 구현되지 않았다.** 2026-11-29 이 실행 환경에서 플레이스 접근은 서비스 이용 제한을 반환했다. 접근 가능한 환경에서 확보한 목록을 명시적으로 입력해야 한다. 목록이 없으면 오류로 중단하며, 일반 키워드 검색으로 자동 대체하지 않는다. 기존 `west-seoul-price-targets.json`의 16개 매장은 플레이스 ID가 확인되지 않아 임의 ID를 추가하지 않았다.

조사 대상의 최상위 필드에 확인한 `naverPlaceId` 문자열을 추가한다. 하나의 플레이스 ID를 여러 매장에 매핑할 수 없다. 목록은 캡처 24시간 이내이고 매장 ID·플레이스 ID·매장명(또는 별칭)·주소·원본 목록 URL이 대상과 일치해야 한다. 주소가 다르면 이전/다른 지점을 확인한 뒤 로컬 매핑을 수정해야 한다. DB 주소는 자동 변경하지 않는다.

아래는 **형식 설명용 합성 예시**다. 실제 매장 ID/플레이스 ID나 실제 수집 결과가 아니다.

```json
{
  "version": 1,
  "capturedAt": "2026-11-30T00:00:00Z",
  "places": [{
    "shopId": "10000000-0000-4000-a000-000000000001",
    "placeId": "123456789",
    "placeName": "테스트샵 홍대점",
    "placeAddress": "서울 마포구 양화로 188",
    "sourceUrl": "https://m.place.naver.com/place/123456789/review/ugc",
    "reviews": [{
      "url": "https://blog.naver.com/test_author/123",
      "title": "주말에 다녀온 곳",
      "publishedDate": "20261129"
    }]
  }]
}
```

대상 파일에서는 같은 `shop.id`를 가진 항목에 `"naverPlaceId": "123456789"`를 지정한다. 형식 검증은 입력이 네이버에서 실제 추출된 목록임을 증명하지 않는다. 키워드 검색 결과를 이 목록으로 변환해 플레이스 연결이 확인됐다고 표시하면 안 된다. 목록에 포함되지 않은 대상은 `missingTargetIds`에 명시하며 0건 수집으로 간주하지 않는다. 실제 빈 리뷰 목록은 `reviews: []`로 전달할 수 있다. 목록 파일은 최대 2MB, 매장 20개, 매장별 리뷰 100개다.

```sh
# 확인한 플레이스 ID가 있는 대상 + 확보한 플레이스별 리뷰 목록 (기본 경로)
pnpm exec tsx scripts/collect-price-sources.ts discover \
  --input /private/path/place-linked-targets.json \
  --place-reviews /private/path/place-review-lists.json \
  --output .local/price-collection

# 명시적 보조 검색: 플레이스 연결을 보장하지 않는다
pnpm exec tsx scripts/collect-price-sources.ts discover \
  --input ../../docs/examples/community-automation/west-seoul-price-targets.json \
  --output .local/price-collection --mode all

# 원문은 호출당 최대 20개. 다음 묶음은 --offset 20으로 실행
pnpm exec tsx scripts/collect-price-sources.ts read \
  --output .local/price-collection --offset 0 --limit 20

# 저장된 본문에서 검수용 가격/상품 후보 생성. 원문 네트워크 요청 없음
pnpm exec tsx scripts/collect-price-sources.ts analyze \
  --output .local/price-collection --catalog /private/path/catalog.json \
  --aliases /private/path/reviewed-aliases.json --limit 20

# 읽은 블로그 목록 확인
pnpm exec tsx scripts/collect-price-sources.ts sources --output .local/price-collection

# 원문에서 관련 지점/가격 근거를 확인한 작성자만 명시적으로 추적
pnpm exec tsx scripts/collect-price-sources.ts track \
  --output .local/price-collection --source-id BLOG_ID \
  --target-ids SHOP_UUID --note '관련 지점의 상품별 가격 근거 확인'

# 이미 추적 중인 출처의 관련 새 글만 선별
pnpm exec tsx scripts/collect-price-sources.ts discover \
  --input ../../docs/examples/community-automation/west-seoul-price-targets.json \
  --output .local/price-collection --mode sources
```

`--mode place`(기본)는 목록 입력만 사용한다. `--mode new`는 신규 출처 검색, `sources`는 추적 작성자만 선별, `all`은 두 보조 검색 경로를 병행한다. 보조 검색은 동일 검색을 한 실행 안에서 공유하고 최대 40회까지 요청한다. 두 경로 모두 최근 14일 후보 중 최대 60개 원문을 매장/지역 순환으로 큐에 넣되, 각 매장 안에서는 최신 글을 우선한다. 보조 검색에서는 다른 지역만 명시한 제목을 제외하고 사유를 남긴다. 오래된 글로 자동 보충하지 않는다. 실제 지점·가격 일치는 별도 검수 대상이다.

RSS 호스트의 robots 정책이 수집을 차단하므로 RSS는 사용하지 않는다. 공식 네이버 검색 API의 최신순 결과에서 작성자 ID를 확인한다. 검색 결과에 노출되지 않는 새 글까지 모두 찾는 것은 보장하지 않는다. 추적 출처가 없는 `sources` 실행은 네트워크 요청 없이 정상 0건이다.

## 재확인 금지와 재실행

- `state.json`의 처리 이력은 본문 캐시의 보관 기간과 별개다. `read`/`analyzed` 글은 다시 검색돼도 원문·사진 요청이나 모델 호출 없이 건너뛴다. 게시물 수정 여부도 확인하지 않는다.
- 원문 파일이 없어져도 이력이 있으면 다시 수집하지 않는다. 분석에 필요한 근거가 분실되었다면 오류로 멈추며 원문을 자동 재요청하지 않는다.
- 최초 읽기에 실패한 글만 누적 두 번까지 시도한다. 실패 결과는 정상 0건과 구분하고 읽기 명령은 실패 종료 코드를 반환한다. 성공한 다른 글은 보존한다.
- 원문 저장 뒤 상태 갱신 전에 중단된 경우 저장 파일로 복구한다. 두 번째 시도 중 중단돼도 저장된 원문을 다시 요청하지 않는다.
- 상태 파일 손상, 근거 파일만 남고 상태 파일이 분실된 경우 빈 이력으로 초기화하지 않는다. 백업을 확인해야 한다.
- 분석은 미분석 원문만 대상으로 한다. 재실행해도 분석 완료 글의 후보를 중복 생성하지 않는다. 카탈로그 변경에 따른 재평가는 별도의 오프라인 검수 작업이며 원문 재수집을 유발하지 않는다.
- 디렉터리 잠금으로 같은 상태 저장소의 동시 실행을 막는다. 강제 종료 후 `collection.lock`이 남으면 해당 PID의 실행 종료를 먼저 확인한 뒤 잠금 파일만 정리한다. 상태/근거 파일을 함께 삭제하지 않는다. 다중 호스트 운영은 아직 지원하지 않는다.

## 산출물

| 파일 | 내용 |
| --- | --- |
| `state.json` | 출처 후보/추적 여부, 게시물 ID에 해당하는 정규 URL, 처리 상태, 시도 횟수 |
| `catalog-snapshot.json` | 검증한 최신 전체 활성 상품·정규 분류/승인 별칭·상품/분류 캡처 시각·전체 개수·연결 커버리지·JAN 지원 범위 |
| `discovery.json` | 이번 실행의 대상·후보 큐·검색 호출 수·기처리 제외 수. `discoveryKind`로 `place_review_list_import`와 `keyword_search` 구분. place 모드는 `placeConnections`·`missingTargetIds`·`evidenceFile` 포함 |
| `place-reviews-<목록 SHA256>.json` | 검증·정규화한 플레이스별 입력 목록. 다음 발견 실행 뒤에도 매장 연결·원본 목록 URL·캡처 시각을 보존 |
| `search-checkpoint.json` | 마지막 완료 검색. 검색 자동 재개 입력은 아니며 중단 진단용 |
| `<URL SHA256>.document.json` | 저장된 원문·발행/수집 시각·본문 내 허용 호스트의 사진 URL |
| `<URL SHA256>.failure.json` | 읽기 실패 유형과 누적 시도 횟수. 원시 인증/네트워크 오류는 출력하지 않음 |
| `<URL SHA256>.analysis.json` | 가격 문맥·상품 후보·지점 근거·날짜 근거·사진 검수 대기열·보류 이유 |
| `<분석입력 SHA256>.reanalyzed.json` | 명시적 오프라인 재분석 결과. 기존 분석·처리 이력을 초기화하지 않음 |
| `batch-<offset>.json`, `analysis-summary.json` | 실행 요약. 이 파일의 건수는 누적 전체 건수가 아닌 해당 실행 건수 |
| `prepared-registrations.json` | 별도 수동 검수 입력과 스냅샷을 검증한 로컬 등록 후보 |

분석 결과는 항상 `needs_review`이며 `reviewed=true`나 검수자 정보를 자동 생성하지 않는다. 단위 불명·다른 탄수·다중 가격·지점 불명·광고·날짜 부재 등의 이유를 남긴다. 상품 언급이나 가격 문맥 수는 등록 가능한 가격 수가 아니다. 피규어 행사·지류·누이류 일반 판매 문맥은 `excludedContexts`에 분리하며, 가챠의 명시적 1회 가격은 함께 제거하지 않는다. 사진 참조만으로 OCR 또는 JAN 대조를 완료했다고 표시하지 않는다.

## 매장 구간별 구매금액 분석

- 원문에 나온 모든 매장의 이름·번호 제목으로 구간을 나눈다. 다른 매장이나 알 수 없는 다음 매장의 가격은 조사 대상의 가격으로 이어 붙이지 않는다. 본문 끝에 덧붙인 지도 메타데이터도 구간에서 제외한다.
- 해당 매장의 `구매)`·`구입 내역` 문맥에서 상품명이 붙은 `(4,000)` 표기를 구매금액 후보로 읽는다. 연도·개수·금액만 있는 괄호·엔화/달러 등의 표기는 이 경로에서 제외한다. 원화는 한국어 구매 문맥에서 추정했음을 이유에 남기고 단위는 `unknown`으로 보존한다. 구매금액을 자동으로 1회 가격으로 바꾸지 않는다.
- 각 가격 줄의 상품명에서 전체 이름·이름 토큰·시리즈 순으로 검수 후보를 찾는다. 앞뒤의 다른 가격 줄에 나온 상품은 섞지 않는다. 시리즈만 맞거나 여러 상품이 남으면 미확정이며, 결과를 맞추기 위한 상품별 임시 별칭을 생성하지 않는다.
- 시리즈와 line의 정규명/승인 별칭을 모두 식별하면 `taxonomy_series_line` 경로에서 **정규 ID 교집합**으로 좁힌다. 여러 IP가 명시되면 모든 IP가 연결돼야 한다. 명시한 탄수는 한국어/일본어/vol 숫자로 비교하고 재판 표기도 보존한다. 복수 상품이면 모두 후보로 유지하며, 알려진 조합이 없으면 `taxonomy_conflict`로 남기고 시리즈 단독 후보로 되돌리지 않는다.
- 같은 표기가 두 축에 있으면 별도로 명시한 IP/라인 문맥으로 역할을 구분하고 `axisOverlaps`에 남긴다. 한 명칭만으로 IP와 line이 모두 확인됐다고 처리하지 않는다. 같은 별칭이 여러 ID에 연결되면 `taxonomy_alias_ambiguous`로 보류한다. `productTaxonomyEvidence`에는 실제 일치 표기·정규 ID·관계 타입·신뢰도·분류 출처를 보존한다.
- `shopId/placeId/section/amountBasis/productLabel/productMatchBasis/productMatchCount/imageEvidence`를 남긴다. 사진은 본문 위치가 같은 매장 구간에 있고 해당 가격 줄에 가장 가까울 때만 붙인다. 동률·다른 구간·위치 없는 이전 캐시는 추정 연결하지 않는다. `imageEvidence.productConfirmed=false`는 실제 상품 판독을 하지 않았다는 뜻이다.
- `analysisVersion=shop_scoped_taxonomy_v2`로 구분한다. 실제 실패 원문의 재분석은 원문/모델 요청 없이 명시적으로 실행할 수 있다. 저장된 원문에 새 위치 메타데이터가 없으면 보존된 원본 HTML이 있는 경우에만 오프라인 재파싱할 수 있으며 원문을 자동 재수집하지 않는다. [실제 분류 매칭 검증](examples/community-automation/taxonomy-price-validation-20261130.json)에서 은혼 10→1건, 닥터 모리키 1건 유지 및 구매금액 4,000/6,000원을 확인했다. 두 금액의 1회 가격·관찰일·사진 판독은 별도 검수 조건으로 남는다.

```sh
pnpm exec tsx scripts/collect-price-sources.ts reanalyze \
  --source-url https://blog.naver.com/BLOG_ID/POST_ID \
  --catalog .local/price-collection/catalog-snapshot.json \
  --output .local/price-collection
```

## 선택한 기계 사진 판독

```sh
# document.images의 0번 사진. 모델명은 기존 사용 가능한 모델을 명시
pnpm exec tsx scripts/collect-price-sources.ts vision \
  --output .local/price-collection --source-url https://blog.naver.com/BLOG_ID/POST_ID \
  --image-index 0 --catalog /private/path/catalog.json --model MODEL_ID --max-calls 1
```

- 저장된 최근 14일 원문에 참조된 사진만 선택한다. 본문을 다시 요청하지 않는다. 사진 번호는 0부터 시작하고, `--image-index 0,1`처럼 지정할 수 있다. 기본 호출 상한은 1회이며 최대 3회다. 자동으로 모든 사진을 판독하지 않는다.
- 허용된 HTTPS 이미지 URL만 직접 다운로드하며 리디렉션·HTML·5MB 초과·지원하지 않는 형식·20M 초과 픽셀·애니메이션을 차단한다. 정규화한 사진을 base64로 모델에 전달한다. 원격 사진 URL을 모델에게 직접 전달하지 않는다.
- 판독 결과에는 상품명/JAN/금액/통화/단위/같은 기계 여부/근거가 포함된다. 불명확한 값은 null/unknown이고 엔화 환산은 하지 않는다. 날짜·지점·현재 재고는 사진으로 추정하지 않는다.
- 카탈로그에 선택적 `janCodes: ["13자리 JAN"]`를 제공할 수 있다. 체크섬과 전체 활성 상품의 유일성을 확인하며, 잘못 읽힌 JAN이나 중복 마스터는 연결하지 않는다. JAN이 없으면 구체적인 전체 상품명/검수 별칭의 정확한 일치만 후보로 삼는다.
- `<이미지URL SHA256>.image.json`에 비공개 사진 근거를, `<원문URL+이미지URL SHA256>.vision.json`에 판독 이력을 저장한다. 호출 전 pending을 남기며 complete/failed/pending이 존재하면 재실행 시 다운로드와 모델 호출을 하지 않는다. 타임아웃이 발생해도 무조건 재호출해 중복 과금하지 않는다.
- `vision-summary.json`은 이번 명령의 호출/후보 수다. 모든 후보는 여전히 needs_review이며, 사진 가격 판독 성공이 상품·지점·방문일 검수 성공이나 실제 등록을 뜻하지 않는다. 모델 변경도 자동 재판독 사유가 아니다.
- 로컬 성공 사진 2장을 기존 nano 모델로 실제 검증해 4,000원·5,000원을 맞게 읽었지만 상품명/JAN의 자동 연결은 0건이었다. 이는 신규 글 성공률을 측정한 결과가 아니다. [검증 기록](examples/community-automation/price-quality-validation-20261129.json)을 참고한다.

## 검수 별칭

`--aliases`는 선택 사항이며 아래 배열을 받는다. 상품 ID는 전체 활성 카탈로그에 있어야 하고, 검수자·시각·근거가 필요하다. 별칭 추가는 상품 마스터를 수정하지 않는다. 같은 이름의 여러 활성 상품이 존재하면 최종 등록 준비에서 모호성을 보류한다.

```json
[
  {
    "productId": "20000000-0000-4000-a000-000000000001",
    "alias": "검수한 구체적인 상품명과 탄수",
    "reviewer": "검수 담당자",
    "reviewedAt": "2026-11-29T00:00:00Z",
    "note": "기계 사진의 JAN과 공식 상품 코드 대조"
  }
]
```

## 수동 검수 후 등록 준비

```sh
pnpm exec tsx scripts/collect-price-sources.ts prepare \
  --output .local/price-collection --input /private/path/reviews.json \
  --catalog /private/path/catalog.json --snapshot /private/path/shop-snapshot.json \
  --aliases /private/path/reviewed-aliases.json
```

검수 입력은 다음 구조다. 아래는 형식 설명용 합성 예시이며 실제 상품/매장/가격 근거가 아니다. `quotes`의 네 필드는 저장된 본문의 정확한 인용이어야 한다. 모델이나 분석 결과를 그대로 검수 완료 입력으로 바꾸지 않는다.

```json
{
  "version": 1,
  "reviews": [
    {
      "url": "https://blog.naver.com/example_author/123",
      "shopId": "10000000-0000-4000-a000-000000000001",
      "productId": "20000000-0000-4000-a000-000000000001",
      "priceKrw": 5000,
      "quotes": {
        "shop": "테스트샵 홍대점",
        "address": "서울 마포구 양화로 188",
        "product": "고양이 피규어 2탄",
        "price": "고양이 피규어 2탄은 1회 5,000원입니다."
      },
      "observation": {
        "date": "2026-11-28",
        "quote": "2026년 11월 28일 방문 기록입니다."
      },
      "review": {
        "reviewer": "검수 담당자",
        "reviewedAt": "2026-11-29T00:00:00Z",
        "shopConfirmed": true,
        "productAndPriceConfirmed": true,
        "note": "원문에서 지점·상품·가격·단위를 확인한 근거"
      }
    }
  ]
}
```

스냅샷은 `{ "version": 1, "capturedAt": "시각", "shops": [...], "existing": [...] }` 구조다. `shops` 항목은 `id/name/address/status`와 선택적 `aliases`, `existing`은 `shopId/productId`다. `prepare`는 24시간 이내 스냅샷만 받으며 실제 운영 적용 시에는 DB 상태를 다시 확인해야 한다. `prepare` 명령 자체는 DB에 연결하거나 스냅샷을 자동 생성하지 않는다. `run --register-dev yes`의 개발 등록용 현황 조회는 별도 경로다.

관찰일이 없으면 `observation`을 생략할 수 있으며 `observedAt=null`, `dateBasis=published`로 보존된다. 초기 자동 등록 대상이 아니므로 별도 검수해야 한다. 기존 등록·중복 주소·비활성 상품·가격 충돌·만료는 등록 준비에서 보류한다. `prepare` 결과는 실제 등록 권한이나 운영 적용 완료를 의미하지 않는다.
