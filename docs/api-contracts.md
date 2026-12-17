# API Contracts

gacha-map 백엔드 엔드포인트 명세서입니다.
엔드포인트를 추가하거나 수정할 때 반드시 이 문서를 함께 업데이트하세요.

---

## 하위 호환 정책 (Backward Compatibility Policy)

> **핵심 원칙**: App Store에 배포된 앱은 즉시 업데이트되지 않는다. 웹 API 변경이 배포되는 순간, 구버전 앱이 동시에 동작해야 한다.

모바일 앱은 두 경로로 서버 데이터에 접근한다:

1. **HTTP API** — Next.js `/api/*` 라우트 호출
2. **Supabase SDK 직접 호출** — `apps/mobile/lib/supabase.ts` 경유

두 레이어 모두 하위 호환을 지켜야 한다.

### HTTP API 규칙

**금지 (Breaking Change):**

- 기존 응답 필드 삭제 또는 이름 변경
- 기존 선택 필드를 새로운 필수 필드로 변경
- 기존 엔드포인트 URL 변경 또는 삭제
- 응답 데이터 타입 변경 (string → number 등)

**허용 (Non-Breaking Change):**

- 응답에 새 필드 추가 (구버전 앱이 무시함)
- 새 엔드포인트 추가
- 기존 필수 필드를 선택적으로 완화
- 성능 최적화, 내부 로직 변경

### Supabase 스키마 규칙

모바일이 SDK로 직접 쿼리하는 테이블/컬럼도 HTTP API와 동일한 규칙 적용.

**금지:**

- 모바일이 직접 읽는 컬럼 삭제 또는 이름 변경
- 컬럼 데이터 타입 변경
- 모바일이 사용하는 RLS 정책 제거 또는 강화

**허용:**

- 새 컬럼 추가
- 새 테이블 추가
- RLS 정책 완화

> 모바일이 직접 쿼리하는 컬럼 확인: `apps/mobile/` 내 Supabase 호출을 grep으로 추적

### Breaking Change가 불가피한 경우

1. 기존 동작 유지 + 새 동작 병렬 추가 (deprecation period)
2. EAS `preview` 빌드 → TestFlight → 실기기에서 수동 검증 완료 후에만 `main` 머지
3. 새 앱 버전이 App Store 배포 후 **최소 2~4주** 후 구버전 지원 종료

### PR 체크리스트

스키마/API 변경 PR에 반드시 명시:

- [ ] Breaking Change 여부
- [ ] Breaking Change인 경우: 새 앱 버전 배포 계획 포함 여부
- [ ] Supabase 스키마 변경 시 모바일 직접 쿼리 컬럼 영향 여부

---

## 목차

- [Shops](#shops)
- [Gacha Products](#gacha-products)
- [Reports](#reports)
- [Shop Applications](#shop-applications)
- [Admin](#admin)

---

## Shops

> 데이터 소스: `public.shops` 테이블 (RLS 적용, `status = 'active'` 고정)

### `GET /api/shops`

승인된 샵 목록을 반환합니다. 지도/목록 화면 공통으로 사용합니다.

#### Query Parameters

| 파라미터 | 타입   | 필수   | 설명                                 |
| -------- | ------ | ------ | ------------------------------------ |
| `q`      | string | 아니오 | 이름/주소 부분 검색 (대소문자 무시)  |
| `tag`    | string | 아니오 | 태그 필터 (배열 포함 여부 검사)      |
| `swLat`  | number | 아니오 | 지도 뷰포트 남서쪽 위도              |
| `swLng`  | number | 아니오 | 지도 뷰포트 남서쪽 경도              |
| `neLat`  | number | 아니오 | 지도 뷰포트 북동쪽 위도              |
| `neLng`  | number | 아니오 | 지도 뷰포트 북동쪽 경도              |
| `offset` | number | 아니오 | 페이지네이션 시작 인덱스 (기본값: 0) |
| `limit`  | number | 아니오 | 한 번에 반환할 최대 수 (기본값: 20)  |

> bbox 필터(`swLat` ~ `neLng`)는 4개 모두 있어야 적용됩니다.

#### Response

```ts
{
  shops: ShopSummary[]
  total: number   // 조건에 맞는 전체 수 (무한 스크롤 종료 판단용)
  offset: number
  limit: number
}

interface ShopSummary {
  id: string        // uuid
  name: string
  address: string | null
  lat: number
  lng: number
  tags: string[]
  image_urls: string[]
  is_authorized: boolean
}
```

#### Examples

```
GET /api/shops
GET /api/shops?q=가챠
GET /api/shops?tag=피규어
GET /api/shops?q=가챠&tag=피규어
GET /api/shops?swLat=37.4&swLng=126.9&neLat=37.6&neLng=127.1
GET /api/shops?offset=20&limit=20
```

#### Error Response

```ts
{
  error: string;
} // HTTP 500
```

#### Source

- Route: `src/app/api/shops/route.ts`
- Table: `public.shops` (Supabase, RLS)
- Updated: 2026-04-09

---

### `GET /api/shops/[id]`

샵 상세 정보를 반환합니다. 마커 클릭 시 상세 데이터 fetch에 사용합니다.

#### Path Parameters

| 파라미터 | 타입   | 필수 | 설명    |
| -------- | ------ | ---- | ------- |
| `id`     | string | 예   | 샵 UUID |

#### Response

```ts
{
  shop: ShopDetail;
}

interface ShopDetail {
  id: string;
  name: string;
  address: string | null;
  lat: number;
  lng: number;
  description: string | null;
  tags: string[];
  image_urls: string[];
  is_authorized: boolean;
  created_at: string;
  updated_at: string;
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 404 (없는 ID) | HTTP 500
```

#### Source

- Route: `src/app/api/shops/[id]/route.ts`
- Table: `public.shops` (Supabase, RLS)
- Updated: 2026-04-09

---

## Gacha Products

> 데이터 소스: `public.gacha_products` 테이블 (RLS 적용, `status = 'active'` 고정)

### `GET /api/gacha-products`

사용자 등록 선택 목록과 공개 상품 검색에서 공통으로 사용하는 상품 목록을 반환합니다.

#### Query Parameters

| 파라미터       | 타입   | 필수   | 설명                                 |
| -------------- | ------ | ------ | ------------------------------------ |
| `q`            | string | 아니오 | 상품명/JAN/product code 부분 검색    |
| `manufacturer` | string | 아니오 | 제조사 필터                          |
| `offset`       | number | 아니오 | 페이지네이션 시작 인덱스 (기본값: 0) |
| `limit`        | number | 아니오 | 한 번에 반환할 최대 수 (기본값: 20)  |

#### Response

```ts
{
  products: GachaProduct[]
  total: number
  offset: number
  limit: number
}

interface GachaProduct {
  id: string
  manufacturer: string
  name: string
  display_name: string
  name_ja: string | null
  name_ko: string | null
  name_en: string | null
  jan_code: string | null
  product_code: string | null
  price_jpy: number | null
  release_month: string | null
  release_week_text: string | null
  types_count: number | null
  official_image_url: string | null
  source_url: string
  source_type: 'official'
  status: 'active'
  created_at: string
  updated_at: string
  last_seen_at: string
}
```

`display_name`은 `name_ko -> name_ja -> name` 순서로 결정됩니다.
`name_ko`는 승인된 대표 한국어명만 반환하며, 자동번역/국내 업체명 후보는 승인 전 공개 기본명으로 쓰지 않습니다.

---

### `GET /api/gacha-products/[id]`

공개 상품 상세 정보를 반환합니다.

#### Response

```ts
{
  product: GachaProduct;
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 404 | HTTP 500
```

---

### `GET /api/admin/gacha-products/[id]/name-candidates`

상품별 한국어명 후보를 반환합니다. 관리자 인증이 필요합니다.

#### Response

```ts
{
  candidates: GachaProductNameCandidate[]
}

interface GachaProductNameCandidate {
  id: string
  product_id: string
  locale: 'ko'
  name: string
  normalized_name: string
  source_type: 'official_ko' | 'domestic_vendor' | 'admin' | 'machine' | 'user_alias'
  source_name: string
  source_url: string | null
  source_product_key: string | null
  confidence: number | null
  status: 'pending' | 'approved' | 'rejected'
  is_primary: boolean
  reviewed_by: string | null
  reviewed_at: string | null
  created_at: string
  updated_at: string
}
```

### `POST /api/admin/gacha-products/[id]/name-candidates`

한국어명 후보를 추가하거나 같은 후보를 갱신합니다.

#### Request Body

```ts
{
  name: string
  source_type?: 'official_ko' | 'domestic_vendor' | 'admin' | 'machine' | 'user_alias'
  source_name?: string
  source_url?: string | null
  source_product_key?: string | null
  confidence?: number | null
  status?: 'pending' | 'approved' | 'rejected'
  is_primary?: boolean
}
```

`status = 'approved'`이고 `is_primary = true`이면 대표 한국어명으로 승인되며 `gacha_products.name_ko`도 갱신됩니다.

### `PATCH /api/admin/gacha-products/[id]/name-candidates/[candidateId]`

후보를 승인/반려합니다.

#### Request Body

```ts
{
  status?: 'pending' | 'approved' | 'rejected'
  is_primary?: boolean
}
```

`status = 'approved'` 또는 `is_primary = true`이면 해당 후보가 대표 한국어명이 됩니다.

### 자동번역 후보 생성 스크립트

OpenAI Responses API로 일본어 상품명을 한국어명 후보로 생성합니다.
결과는 `source_type = 'machine'`, `source_name = 'openai'`, `status = 'pending'`으로 저장되며 공개 기본명으로 바로 쓰지 않습니다.
수집/번역 배치 스크립트는 서비스 프로젝트가 아니라 `~/Desktop/gacha-collector`에서 실행합니다.

```bash
cd ~/Desktop/gacha-collector
npm run generate:gacha-product-ko-names -- --limit=20 --manufacturer=takara_tomy_arts
npm run generate:gacha-product-ko-names -- --dry-run --limit=5
```

필요 환경 변수:

- `OPENAI_API_KEY`
- `OPENAI_TRANSLATION_MODEL` (선택, 기본값 `gpt-5.4-nano`, fallback `gpt-4o-mini`)

---

### 구성품 표시명 계약 (2026-11-19)

`GET /api/gacha-products/[id]/variants`, `POST /api/gacha-products/[id]/roll`의 `variant`, `GET /api/gacha-products/[id]/roll-status`의 기존 결과는 아래 표시 필드를 제공한다. 배포된 모바일 앱도 사용하는 `name_ko`에는 실제 한국어명이 없으면 표시용 `구성품 N`을 반환한다. DB와 관리자 API의 원본 `name_ko`는 수정하지 않는다.

| 필드 | 의미 |
| --- | --- |
| `name_ko`, `display_name` | 유효한 한국어명 또는 `sort_order` 기반 `구성품 N` |
| `name_status` | `translated`: 유효한 번역, `translation_pending`: 원문/잘못된 번역이 있어 보완 필요, `unnamed`: 현재 표시 가능한 원문과 번역 없음 |
| `translated_name_ko` | 유효한 실제 번역만 반환하며, 번호 fallback이면 `null` |

번호는 필터링한 배열의 index가 아니라 저장된 양의 정수 `sort_order`를 사용한다. 유효한 번호가 없으면 `구성품`을 반환한다. `roll-stats`와 `collection`의 `variantNameKo`, 공개 공유 화면과 OG 이미지도 같은 규칙을 쓴다. 공유 화면의 번호 문구는 해당 locale로 표시한다. 원문 이름이 없는 구성품은 정상 상태이며 이미지에서 임의 이름을 생성하지 않는다. 상품 대표명의 한국어 번역 정책은 유지한다.

### `GET /api/shops/[id]/external-profiles`

활성 매장의 확인된 네이버 플레이스·Instagram 연결만 반환한다. 발견 후보, 미연결, 검수/거절 상태는 공개하지 않는다. 프로필 연결은 사업자 소유권 인증이나 상품·가격 검증을 의미하지 않는다.

Collector가 연결한 Instagram은 같은 원문 URL의 네이버 부모 연결이 verified일 때만 공개한다. 부모 연결을 검수 보류하면 종속 Instagram도 공개에서 제외한다. 수동 검증한 Instagram 연결은 독립 근거로 유지한다.

응답: `{ shop_id: string, profiles: ShopExternalProfile[] }` (최대 2개).
각 프로필은 `provider` (`naver`/`instagram`), 정확한 `profile_url`, `username`, `display_name`, `biography`, `address`, `category`, `image_url`, `website_url`, `last_verified_at`, `is_shared`를 포함한다. 선택적인 소개/이미지/웹사이트는 `null`일 수 있다. `last_verified_at`은 지점 연결 근거 확인 시각이며 메타데이터를 읽었다는 이유로 갱신하지 않는다. 공용 인스타 계정은 여러 매장에 연결될 수 있으며 `is_shared=true`다.

`400`: 잘못된 매장 ID. `404`: 미존재/비활성 매장. `503`: 저장소/스키마 장애(빈 목록 성공으로 대체하지 않음). 연결이 없는 정상 매장은 `200`과 빈 배열이다. 성공 응답은 `no-store`. 원본 근거, 대기 제안, 거절 사유, 내부 source key/해시 및 수집 재시도 상태는 서버 전용이며 공개하지 않는다.

### `GET /api/shops/[id]/instagram-products`

샵의 최근 14일 Instagram 상품 공지를 별도 출처로 조회한다. `limit`은 1~50 정수(기본 20)이며 활성 매장만 조회한다. 기존 사업자 등록/사용자 제보 목록은 수정하지 않는다. 신규 스키마 운영 적용 전에는 배포하지 않는다.

```ts
{
  shop_id: string;
  source: "instagram_announcement";
  is_realtime_stock: false;
  max_age_days: 14;
  offers: Array<{
    product_id: string;
    product_name_ko: string | null;
    official_image_url: string | null;
    price_krw: number | null;
    price_unit: "per_play" | "per_piece" | "set" | "unknown";
    announcement: "arrived" | "restocked" | "sold_out";
    observed_at: string; // 원문 게시 시각, 실제 입고 시각으로 단정하지 않음
    source_url: string;
    source_account: string;
  }>;
}
```

매장·상품 연결이 검증된 공지만 반환하고 상품별 가장 최근 공지를 사용한다. 미공개 가격은 `null`, 일본 정가는 환산하지 않는다. `set` 가격을 1회 가격으로 해석하지 않는다. 예정/검수/기한 경과 공지는 제외하며 현재 재고를 보장하지 않는다. 원문 전체, 검수 메모, 수집 커서/인증값은 노출하지 않는다. 잘못된 입력 `400`, 미존재/비활성 매장 `404`, 저장소·스키마 장애 `503`. 성공 응답은 `no-store`다.

## Gacha Roll

무료 일일 뽑기 게임 기능. 기획: Notion [🎰 가챠 돌려보기 기획] / [🎲 가챠 뽑기 통계/기록 기획]. DB: `gacha_roll_results`.

### `POST /api/gacha-products/[id]/roll`

로그인 필요. 서버에서 랜덤 variant를 선택해 기록하고 결과를 반환합니다.

#### Response

```ts
{
  variant: GachaProductVariant;
  rollId: string;
  permission: GachaRollPermission;
  stats: GachaRollStats; // 이번 뽑기 반영된 최신 통계
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 401 | HTTP 422 (no_variants) | HTTP 500
```

`ephemeral` rollId는 레거시 DB unique 제약이 아직 남아있는 환경에서 insert가 실패했을 때 반환되며, 이 경우 `stats`는 이번 뽑기를 제외한 값입니다(알려진 한계).

### `GET /api/gacha-products/[id]/roll-status`

로그인 여부와 무관하게 호출 가능. 뽑기 가능 여부(`canRoll`)를 반환합니다.

### `GET /api/gacha-products/[id]/roll-stats`

특정 가챠 상품에 대한 로그인 유저의 뽑기 통계를 반환합니다. 비로그인이어도 401이 아니라 빈 통계를 반환합니다.

#### Response

```ts
GachaRollStats;

interface GachaRollStats {
  totalCount: number; // 이 상품 누적 뽑기 횟수
  todayCount: number; // 오늘(KST) 뽑기 횟수
  variantStats: GachaRollVariantStat[]; // variant별 누적 개수, count 내림차순
}

interface GachaRollVariantStat {
  variantId: string;
  variantName: string;
  variantNameKo: string | null;
  variantImageUrl: string | null;
  count: number;
}
```

비로그인/기록 없음: `{ totalCount: 0, todayCount: 0, variantStats: [] }`.

### `GET /api/users/gacha-collections`

로그인 유저가 지금까지 뽑아본 모든 가챠 상품을 컬렉션 단위로 집계해 반환합니다. 기획: Notion [🗂️ 가챠 컬렉션 기획].

인증: 선택 — 비로그인 시 401이 아니라 빈 목록을 200으로 반환합니다 (`roll-stats`와 동일 패턴).

#### Response

```ts
{
  collections: GachaCollectionSummary[];
}

interface GachaCollectionSummary {
  productId: string;
  productDisplayName: string; // name_ko -> name_ja -> name
  productImageUrl: string | null;
  totalVariants: number; // 현재 status='active'인 variant 수 기준
  collectedCount: number; // distinct 뽑은 variant 수
  isComplete: boolean; // totalVariants > 0 && collectedCount >= totalVariants
}
```

정렬: 완성 항목(`isComplete: true`) 우선, 그다음 `collectedCount` 내림차순.

상품/variant가 이후 `hidden`/`archived`로 바뀌어도 과거에 뽑은 기록은 목록에서 계속 노출됩니다. 단 `totalVariants`(분모)는 항상 현재 active variant 수 기준이라, 상품 구성이 바뀌면 진행률/완성 여부가 재계산될 수 있습니다.

비로그인/기록 없음: `{ collections: [] }`.

### `GET /api/gacha-products/[id]/collection`

특정 가챠 상품의 전체 variant 목록과, 로그인 유저의 수집 여부/개수를 함께 반환합니다. 컬렉션 상세(그리드) 화면용.

인증: 선택 — 비로그인 시 401이 아니라 전체 variant를 미수집(`collected: false, count: 0`) 상태로 200 반환합니다.

#### Response

```ts
GachaCollectionDetail;

interface GachaCollectionDetail {
  productId: string;
  totalVariants: number;
  collectedCount: number;
  isComplete: boolean;
  variants: GachaCollectionVariant[];
}

interface GachaCollectionVariant {
  variantId: string;
  variantName: string;
  variantNameKo: string | null;
  variantImageUrl: string | null;
  collected: boolean;
  count: number; // 중복 포함 누적 뽑은 횟수
}
```

`variants`는 해당 상품의 `status='active'` variant만 `sort_order` 순으로 포함합니다.

---

## Reports

> 제보 API는 비로그인도 제출할 수 있습니다. 로그인 사용자는 `user_id`가 기록되고, 익명/로그인 요청 모두 남용 방지를 위한 rate limit이 적용됩니다.

### `POST /api/reports`

제보를 제출합니다.

#### Request Body

```ts
{
  report_type: "new_shop" | "fix_info" | "closed" | "other";
  content: string; // 10~1000자
  shop_id?: string; // 관련 샵 UUID (선택)
  reporter_name?: string; // 선택, 50자 이하
  reporter_contact?: string; // 선택, 100자 이하
}
```

#### Response

```ts
{
  id: string; // 생성된 제보 UUID
  gachaBonusGranted: boolean; // 로그인 사용자의 오늘 액션 보너스가 상한 이내라 가챠 뽑기 기회가 실제로 늘었는지
} // HTTP 201
```

#### Error Response

```ts
{
  error: string;
}
// 400 — report_type 유효하지 않음 | content 길이 조건 미충족 | shop_id 형식 오류 | reporter 필드 길이 초과
// 429 — rate limit 초과
// 500 — DB 오류
```

#### Source

- Route: `src/app/api/reports/route.ts`
- Table: `public.reports` (Supabase, RLS)
- Updated: 2026-08-08

---

## Auth

### `GET /api/auth/callback`

Supabase PKCE 콜백 (Google·Apple OAuth). `?code=` 파라미터를 세션으로 교환한다. `returnUrl`을 우선 사용하고 기존 `next`도 지원한다. 동일 오리진 경로와 쿼리(예: `/ko/shop-application?shopId=<UUID>`)를 보존하고, 외부 URL 또는 생략 시 `/`로 이동한다.

### `GET /api/auth/kakao`

Kakao OAuth 진입. 카카오 인증 페이지로 리다이렉트.

### `GET /api/auth/kakao/callback`

Kakao OAuth 콜백. 코드 교환 → 사용자 upsert → 세션 생성 → 앱으로 리다이렉트.

### `GET /api/auth/naver`

Naver OAuth 진입. 네이버 인증 페이지로 리다이렉트.

### `GET /api/auth/naver/callback`

Naver OAuth 콜백. 코드 교환 → 사용자 upsert → 세션 생성 → 앱으로 리다이렉트.

**필요한 환경 변수:**

| 변수                  | 설명                     |
| --------------------- | ------------------------ |
| `KAKAO_CLIENT_ID`     | 카카오 앱 REST API 키    |
| `KAKAO_CLIENT_SECRET` | 카카오 앱 시크릿 키      |
| `NAVER_CLIENT_ID`     | 네이버 애플리케이션 ID   |
| `NAVER_CLIENT_SECRET` | 네이버 클라이언트 시크릿 |

---

## Admin

> 모든 어드민 엔드포인트는 `user_profiles.role = 'admin'` 인 사용자만 접근 가능합니다.
> (미들웨어는 빠른 응답을 위해 `app_metadata.role`로 1차 확인, API는 `user_profiles` 테이블로 최종 확인)
> Supabase `service_role` 키를 사용하여 RLS를 bypass합니다.

---

### `GET /api/admin/shops`

어드민용 샵 전체 목록을 반환합니다. status 필터로 전체/무시된 샵을 구분합니다.

#### Query Parameters

| 파라미터 | 타입             | 필수   | 설명                                 |
| -------- | ---------------- | ------ | ------------------------------------ |
| `status` | active \| hidden | 아니오 | 상태 필터 (기본값: active)           |
| `q`      | string           | 아니오 | 이름/주소 부분 검색                  |
| `offset` | number           | 아니오 | 페이지네이션 시작 인덱스 (기본값: 0) |
| `limit`  | number           | 아니오 | 한 번에 반환할 최대 수 (기본값: 50)  |

#### Response

```ts
{
  shops: AdminShopItem[]
  total: number
  offset: number
  limit: number
}

interface AdminShopItem {
  id: string
  name: string
  address: string | null
  lat: number
  lng: number
  tags: string[]
  is_authorized: boolean
  status: 'active' | 'hidden' | 'archived'
  created_at: string
}
```

---

### `PATCH /api/admin/shops/[id]`

샵의 상태 또는 인증 여부를 변경합니다. 무시(hidden) on/off와 인증 부여 모두 이 엔드포인트로 처리합니다.

#### Request Body

```ts
{
  status?: 'active' | 'hidden'
  is_authorized?: boolean
}
```

#### Response

```ts
{
  shop: AdminShopItem;
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 400 (유효하지 않은 값) | HTTP 404 | HTTP 500
```

---

### `GET /api/admin/gacha-products`

어드민용 상품 마스터 목록을 반환합니다.

#### Query Parameters

| 파라미터       | 타입                         | 필수   | 설명                                 |
| -------------- | ---------------------------- | ------ | ------------------------------------ |
| `status`       | active \| hidden \| archived | 아니오 | 상태 필터 (기본값: active)           |
| `q`            | string                       | 아니오 | 상품명/JAN/product code 부분 검색    |
| `manufacturer` | string                       | 아니오 | 제조사 필터                          |
| `offset`       | number                       | 아니오 | 페이지네이션 시작 인덱스 (기본값: 0) |
| `limit`        | number                       | 아니오 | 한 번에 반환할 최대 수 (기본값: 50)  |

#### Response

```ts
{
  products: AdminGachaProductItem[]
  total: number
  offset: number
  limit: number
}
```

---

### `PATCH /api/admin/gacha-products/[id]`

상품 마스터의 관리자 보정 필드를 수정합니다.

#### Request Body

```ts
{
  name?: string
  name_ja?: string | null
  name_ko?: string | null
  name_en?: string | null
  status?: 'active' | 'hidden' | 'archived'
  official_image_url?: string | null
}
```

#### Response

```ts
{
  product: AdminGachaProductItem;
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 400 | HTTP 404 | HTTP 500
```

---

### `GET /api/admin/reports`

제보(`reports`) 목록을 반환합니다.

#### Query Parameters

| 파라미터 | 타입                            | 필수   | 설명                        |
| -------- | ------------------------------- | ------ | --------------------------- |
| `status` | pending \| reviewed \| resolved | 아니오 | 상태 필터 (기본값: pending) |
| `offset` | number                          | 아니오 | 기본값: 0                   |
| `limit`  | number                          | 아니오 | 기본값: 50                  |

#### Response

```ts
{
  reports: AdminReportItem[]
  total: number
  offset: number
  limit: number
}

interface AdminReportItem {
  id: string
  shop_id: string | null
  shop_name: string | null
  report_type: 'new_shop' | 'fix_info' | 'closed' | 'other'
  reporter_name: string | null
  reporter_contact: string | null
  content: string
  status: 'pending' | 'reviewed' | 'resolved'
  created_at: string
}
```

---

### `POST /api/admin/reports/[id]/approve`

제보를 검토 완료 처리합니다.

#### Response

```ts
{
  report: {
    id: string;
    status: "reviewed";
  }
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 404 | HTTP 500
```

---

### `POST /api/admin/reports/[id]/reject`

제보를 처리 완료 상태로 변경합니다.

#### Response

```ts
{
  report: {
    id: string;
    status: "resolved";
  }
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 400 | HTTP 404 | HTTP 500
```

---

## Shop Applications

> 사업자 전용 샵 등록/소유권 신청. 일반 사용자 제보(`reports`)와 분리된 흐름.
> 모든 엔드포인트는 인증 필수 (Bearer token).

### `POST /api/shop-applications`

사업자 샵 등록 또는 소유권 주장 신청을 제출합니다.

새 웹과 앱은 `POST /api/shop-applications?version=2`를 사용합니다. JSON 본문 또는 `multipart/form-data`의 `payload` 필드에 아래 데이터를 넣고 `consent_privacy: true`를 보냅니다. 신규 등록에는 `documents` 필드로 사업자등록증을 첨부합니다. 기존 샵 소유권 신청은 첨부가 선택입니다. 업로드는 최대 3개, 파일당 10MB이며 JPEG, PNG, WebP, PDF를 받습니다.

이전 앱이 버전과 동의 필드 없이 보내는 `application/json` 요청도 접수합니다. 서버가 별도 동의 시각이나 증빙을 기록하지 않으며, 신규 등록의 좌표가 비어 있으면 주소 검색 결과가 한 곳일 때 보완합니다. 버전 없는 multipart와 동의 필드가 포함된 요청에는 새 요청과 같은 동의 및 첨부 검증을 적용합니다.

#### Request Body

```ts
// claim_shop (기존 샵 소유권 주장)
{
  type: "claim_shop";
  shop_id: string; // 필수
  business_registration_number: string;
  representative_name: string;
  phone_number: string;
  message?: string;
  consent_privacy: true; // v2 필수
}

// new_shop (신규 샵 등록)
{
  type: "new_shop";
  shop_name: string; // 필수
  address: string;   // 필수
  lat?: number;
  lng?: number;
  business_registration_number: string;
  representative_name: string;
  phone_number: string;
  message?: string;
  consent_privacy: true; // v2 필수
}
```

#### Response

```ts
{
  id: string;
} // HTTP 201
```

#### Error Response

```ts
{
  error: string;
  code: string;
} // HTTP 400 | HTTP 401 | HTTP 409 (중복 pending 신청) | HTTP 500
```

---

### `GET /api/shop-applications`

내 신청 내역을 조회합니다.

#### Response

```ts
{
  applications: ShopOwnerApplication[];
  total: number;
}
```

---

### `GET /api/shop-applications/shop-candidates?q=가챠코너`

사업자 신규 등록에서 소유자가 없는 활성 샵을 이름으로 찾습니다. 웹 세션 또는 모바일 Bearer 토큰이 필요합니다.

- `q`는 최대 100자입니다. 이름의 글자나 숫자가 2개 미만이면 빈 배열을 반환합니다.
- 이름 완전 일치, 접두 일치, 부분 일치, 한 글자 편집 거리 순으로 최대 5개를 반환합니다. 후보 풀은 제한되며 일반 샵 검색의 지역 지오코딩 fallback을 사용하지 않습니다.
- 조회 결과는 `claimable: true`입니다. 제출은 기존 `POST /api/shop-applications`의 `claim_shop`이 소유자 및 활성 상태를 다시 확인합니다.

```ts
{
  candidates: Array<{
    id: string;
    name: string;
    address: string | null;
    claimable: boolean;
  }>;
}
```

오류는 `400`(길이 초과), `401`(인증 필요), `500`(조회 실패)와 `{ error: string }`으로 반환합니다.

### `GET /api/admin/shop-applications`

> Admin 전용

신청 목록을 조회합니다.

#### Query Parameters

| 파라미터 | 타입   | 필수   | 설명                                  |
| -------- | ------ | ------ | ------------------------------------- |
| `status` | string | 아니오 | `pending` \| `approved` \| `rejected` |
| `type`   | string | 아니오 | `new_shop` \| `claim_shop`            |
| `offset` | number | 아니오 | 페이지 오프셋 (기본값: 0)             |
| `limit`  | number | 아니오 | 최대 100 (기본값: 50)                 |

#### Response

```ts
{
  applications: AdminShopOwnerApplicationItem[];
  total: number;
  offset: number;
  limit: number;
}
```

---

### `PATCH /api/admin/shop-applications/[id]`

> Admin 전용

신청을 승인하거나 거절합니다.

#### Request Body

```ts
{
  action: "approve" | "reject";
  admin_note?: string;
}
```

승인(`approve`) 시:

- `claim_shop`: `shops.owner_id` 업데이트
- `new_shop`: 새 샵 생성 (`is_authorized: true`)
- 신청자의 `user_profiles.role = 'shop_owner'`로 승격

#### Response

```ts
{
  id: string;
  status: "approved" | "rejected";
}
```

#### Error Response

```ts
{
  error: string;
} // HTTP 400 | HTTP 401 | HTTP 403 | HTTP 404 | HTTP 409 | HTTP 500
```

### `GET /api/internal/support-intake`

운영 접수 작업이 앱 제보와 사업자 등록 신청의 메타데이터를 읽는 서버 전용 API다. `Authorization: Bearer <SUPPORT_INTAKE_SECRET>`이 필요하다.

| 파라미터 | 설명 |
| --- | --- |
| `source` | `report` 또는 `application` |
| `since` | 시간대가 포함된 ISO 8601 시각 |
| `afterId` | 선택. 직전 페이지의 마지막 접수 UUID |

한 번에 최대 50건을 `(createdAt, id)` 오름차순으로 반환한다. 첫 호출에는 `since` 시각을 포함한다. 이후 마지막 행의 `createdAt`과 `id`를 그대로 `since`와 `afterId`로 전달한다.

```ts
{ events: Array<{ id: string; createdAt: string; kind: string }> }
```

인증 실패는 `401`, 잘못된 입력은 `400`, 저장소 조회 실패는 `503`을 반환한다. 응답은 캐시하지 않는다.
