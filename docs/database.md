# 데이터베이스

Supabase (PostgreSQL)를 사용합니다. 전체 스키마는 `supabase/schema.sql`을 참고하세요.

## 테이블

### `user_profiles` — 사용자 프로필

| 컬럼         | 타입        | 설명                                             |
| ------------ | ----------- | ------------------------------------------------ |
| `id`         | uuid        | PK, `auth.users(id)` FK (ON DELETE CASCADE)      |
| `role`       | text        | `user` \| `shop_owner` \| `admin` (기본값: user) |
| `email`      | text        | 이메일 (선택)                                    |
| `name`       | text        | 표시 이름 (선택)                                 |
| `created_at` | timestamptz | 생성일                                           |
| `updated_at` | timestamptz | 수정일 (트리거로 자동 갱신)                      |

가입 시 `on_auth_user_created` 트리거가 `auth.users`에 INSERT되면 자동으로 생성된다.
Admin 역할 부여는 Supabase Studio에서 `role` 컬럼을 수동 변경한다.

---

### `shops` — 가챠샵

| 컬럼          | 타입             | 설명                                |
| ------------- | ---------------- | ----------------------------------- |
| `id`          | uuid             | PK                                  |
| `name`        | text             | 샵 이름                             |
| `address`     | text             | 주소                                |
| `lat`         | double precision | 위도                                |
| `lng`         | double precision | 경도                                |
| `description` | text             | 설명 (선택)                         |
| `tags`        | text[]           | 태그 목록                           |
| `image_urls`  | text[]           | 이미지 URL 목록                     |
| `status`      | text             | `active` \| `hidden` \| `archived`  |
| `reported_by` | uuid             | 제보한 유저 (auth.users FK)         |
| `owner_id`    | uuid             | 승인된 사업자 (auth.users FK, 선택) |
| `created_at`  | timestamptz      | 생성일                              |
| `updated_at`  | timestamptz      | 수정일 (트리거로 자동 갱신)         |

**샵 상태 흐름**

```
active (지도에 노출)
  ↓
hidden / archived (관리자에 의해 숨김 또는 보관)
```

---

### `reports` — 제보

| 컬럼               | 타입        | 설명                                            |
| ------------------ | ----------- | ----------------------------------------------- |
| `id`               | uuid        | PK                                              |
| `user_id`          | uuid        | 제보자 (auth.users FK, NOT NULL)                |
| `shop_id`          | uuid        | 관련 샵 (선택, shops FK)                        |
| `report_type`      | text        | `new_shop` \| `fix_info` \| `closed` \| `other` |
| `reporter_name`    | text        | 제보자 이름 (선택)                              |
| `reporter_contact` | text        | 제보자 연락처 (선택)                            |
| `content`          | text        | 제보 내용 (10~1000자)                           |
| `status`           | text        | `pending` \| `reviewed` \| `resolved`           |
| `created_at`       | timestamptz | 생성일                                          |

제보는 비로그인도 가능하다. 로그인 사용자는 `user_id`가 기록되고, 비로그인 제보는 `user_id = null`로 저장된다.

---

### `wishlists` — 찜하기

| 컬럼         | 타입        | 설명                 |
| ------------ | ----------- | -------------------- |
| `id`         | uuid        | PK                   |
| `user_id`    | uuid        | 유저 (auth.users FK) |
| `shop_id`    | uuid        | 샵 (shops FK)        |
| `created_at` | timestamptz | 생성일               |

`(user_id, shop_id)` unique 제약으로 중복 찜 방지.

---

### `gacha_products` — 가챠 상품 마스터

| 컬럼                 | 타입        | 설명                                  |
| -------------------- | ----------- | ------------------------------------- |
| `id`                 | uuid        | PK                                    |
| `manufacturer`       | text        | 제조사 (`bandai`, `takara_tomy_arts`) |
| `name`               | text        | 공식 상품명                           |
| `normalized_name`    | text        | 중복 판정용 정규화 상품명             |
| `name_ja`            | text        | 일본어명                              |
| `name_ko`            | text        | 승인된 대표 한국어명 캐시             |
| `name_en`            | text        | 관리자 보정 영어명                    |
| `jan_code`           | text        | JAN 코드 (있을 때)                    |
| `product_code`       | text        | 제조사 상품 코드 (있을 때)            |
| `price_jpy`          | integer     | 엔화 가격                             |
| `release_month`      | date        | 출시월 (`YYYY-MM-01`)                 |
| `release_week_text`  | text        | 원천 출시 주차/시기 텍스트            |
| `types_count`        | integer     | 종류 수                               |
| `official_image_url` | text        | 공식 이미지 URL                       |
| `source_url`         | text        | 공식 상품 URL                         |
| `source_type`        | text        | `official`                            |
| `status`             | text        | `active` \| `hidden` \| `archived`    |
| `created_at`         | timestamptz | 생성일                                |
| `updated_at`         | timestamptz | 수정일 (트리거로 자동 갱신)           |
| `last_seen_at`       | timestamptz | 마지막 수집 확인 시각                 |

`jan_code`, `(manufacturer, product_code)`, `(manufacturer, normalized_name, release_month)` 순서로 중복 상품을 판정한다.
한국어명은 `gacha_product_name_candidates`에서 승인된 대표 후보만 `name_ko`에 반영한다.

---

### `gacha_product_name_candidates` — 가챠 상품 한국어명 후보

| 컬럼                 | 타입        | 설명                                                                  |
| -------------------- | ----------- | --------------------------------------------------------------------- |
| `id`                 | uuid        | PK                                                                    |
| `product_id`         | uuid        | `gacha_products(id)` FK                                               |
| `locale`             | text        | `ko`                                                                  |
| `name`               | text        | 한국어명 후보                                                         |
| `normalized_name`    | text        | 중복 판정용 정규화명                                                  |
| `source_type`        | text        | `official_ko` \| `domestic_vendor` \| `admin` \| `machine` \| `user_alias` |
| `source_name`        | text        | 출처 이름                                                             |
| `source_url`         | text        | 출처 URL (있을 때)                                                    |
| `source_product_key` | text        | 출처 내 식별자 (있을 때)                                              |
| `confidence`         | numeric     | 자동 매칭/번역 신뢰도 (0~1, 선택)                                     |
| `status`             | text        | `pending` \| `approved` \| `rejected`                                 |
| `is_primary`         | boolean     | 승인된 대표 한국어명 여부                                             |
| `reviewed_by`        | uuid        | 검수한 관리자                                                         |
| `reviewed_at`        | timestamptz | 검수 시각                                                             |
| `created_at`         | timestamptz | 생성일                                                                |
| `updated_at`         | timestamptz | 수정일 (트리거로 자동 갱신)                                           |

자동번역명과 국내 업체명은 바로 공식명으로 취급하지 않고 후보로 저장한다.
`approved + is_primary` 후보만 `gacha_products.name_ko`에 동기화한다.

---

### `gacha_product_name_translation_failures` — 가챠 상품 한국어명 번역 실패

| 컬럼                | 타입        | 설명                                      |
| ------------------- | ----------- | ----------------------------------------- |
| `id`                | uuid        | PK                                        |
| `product_id`        | uuid        | `gacha_products(id)` FK                   |
| `locale`            | text        | `ko`                                      |
| `source_name`       | text        | `openai`                                  |
| `model`             | text        | 시도한 OpenAI 모델                        |
| `error_code`        | text        | 정규화된 실패 유형                        |
| `error_message`     | text        | 마지막 오류 메시지                        |
| `attempt_count`     | integer     | 누적 실패 횟수                            |
| `last_attempted_at` | timestamptz | 마지막 실패 시각                          |
| `resolved_at`       | timestamptz | 재시도 성공 시각, 미해결이면 `null`       |

`resolved_at IS NULL`인 row는 수기 입력 또는 추가 검수가 필요한 목록이다.

---

### `gacha_product_sources` — 상품 수집 출처

| 컬럼                 | 타입        | 설명                    |
| -------------------- | ----------- | ----------------------- |
| `id`                 | uuid        | PK                      |
| `product_id`         | uuid        | `gacha_products(id)` FK |
| `source_name`        | text        | 수집기 이름             |
| `source_url`         | text        | 원천 URL                |
| `source_product_key` | text        | 원천 내 상품 식별자     |
| `raw_name`           | text        | 원천 상품명             |
| `raw_price_text`     | text        | 원천 가격 텍스트        |
| `raw_release_text`   | text        | 원천 출시 텍스트        |
| `raw_image_url`      | text        | 원천 이미지 URL         |
| `fetched_at`         | timestamptz | 수집 시각               |
| `content_hash`       | text        | 변경 감지용 해시        |

원문 상세 설명/본문은 저장하지 않고, 식별과 변경 추적에 필요한 최소 필드만 저장한다.

---

### `shop_gacha_products` — 샵별 가챠 상품 보유 정보

| 컬럼                  | 타입        | 설명                                             |
| --------------------- | ----------- | ------------------------------------------------ |
| `id`                  | uuid        | PK                                               |
| `shop_id`             | uuid        | `shops(id)` FK                                   |
| `gacha_product_id`    | uuid        | `gacha_products(id)` FK                          |
| `availability_status` | text        | `seen` \| `available` \| `sold_out` \| `unknown` |
| `source`              | text        | `user_report` \| `shop_owner` \| `admin`         |
| `reported_by`         | uuid        | 제보자                                           |
| `verified_by`         | uuid        | 검증한 관리자                                    |
| `verified_at`         | timestamptz | 검증 시각                                        |
| `created_at`          | timestamptz | 생성일                                           |
| `updated_at`          | timestamptz | 수정일 (트리거로 자동 갱신)                      |

`(shop_id, gacha_product_id)` unique 제약으로 같은 샵의 같은 상품 중복 등록을 방지한다.

---

### `shop_owner_applications` — 사업자 샵 등록/소유권 신청

일반 사용자 제보(`reports`)와 분리된, 사업자 전용 신청 테이블이다.

| 컬럼                           | 타입             | 설명                                        |
| ------------------------------ | ---------------- | ------------------------------------------- |
| `id`                           | uuid             | PK                                          |
| `type`                         | text             | `new_shop` \| `claim_shop`                  |
| `user_id`                      | uuid             | 신청자 (auth.users FK, ON DELETE CASCADE)   |
| `shop_id`                      | uuid             | 소유권 주장 대상 샵 (claim_shop일 때, 선택) |
| `business_registration_number` | text             | 사업자 등록번호                             |
| `representative_name`          | text             | 대표자 이름                                 |
| `phone_number`                 | text             | 전화번호                                    |
| `shop_name`                    | text             | 샵 이름 (new_shop일 때 필수)                |
| `address`                      | text             | 주소 (new_shop일 때 필수)                   |
| `lat`                          | double precision | 위도 (선택)                                 |
| `lng`                          | double precision | 경도 (선택)                                 |
| `message`                      | text             | 추가 메시지 (선택)                          |
| `status`                       | text             | `pending` \| `approved` \| `rejected`       |
| `admin_note`                   | text             | 어드민 메모 (선택)                          |
| `created_at`                   | timestamptz      | 생성일                                      |
| `updated_at`                   | timestamptz      | 수정일 (트리거로 자동 갱신)                 |

승인 처리는 `approve_shop_owner_application(application_id, note)` RPC로 원자적으로 수행된다.

- `claim_shop` 승인: `shops.owner_id = user_id` 업데이트
- `new_shop` 승인: 새 shops row 생성 (`is_authorized = true`) + `user_profiles.role = 'shop_owner'`로 승격

---

## RLS 정책

### 프로필 역할 보호 — 개발·운영 적용 완료 (2026-11-20)

[`20261120025508_protect_profile_roles.sql`](../supabase/migrations/20261120025508_protect_profile_roles.sql)의 `protect_profile_role_trigger`는 공개 클라이언트(`anon`, `authenticated`)가 자신의 프로필을 수정할 수 있어도 `role`을 바꾸지 못하게 한다. INSERT는 기본 `user` 역할만 허용하고, UPDATE는 역할 값 변경을 거부한다. UPSERT의 두 경로도 검사한다. 같은 역할을 포함한 정상 프로필 편집·가입과 서버의 `service_role` 승인 흐름은 유지한다.

트리거 함수는 `SECURITY INVOKER`, 빈 `search_path`, 공개 EXECUTE 제거 상태다. 공개 역할의 테이블 TRUNCATE·REFERENCES·TRIGGER 권한도 제거했다. RLS와 기존 SELECT·INSERT·UPDATE 계약은 유지한다. 역할 관리 작업은 서버 경로로 수행한다. 개발·운영 회귀 및 기존 자동 승인 회귀가 통과했으며 고객 역할 변경 없이 합성 테스트를 롤백했다. [점검·적용 기록](./plans/20261120-withdrawal-and-profile-security-audit.md).


### 운영 문의 자동 처리 — 개발·운영 적용 완료 (2026-11-20)

`20261119044847_support_auto_resolution.sql`, `20261119045153_support_case_review_history.sql`, `20261119053546_support_case_stale_delivery_guards.sql`은 기존 테이블의 데이터를 수정하지 않고 서버 전용 처리 기록을 추가한다. 선행 의존성은 3인자 `approve_shop_owner_application(uuid,text,boolean)` 승인 RPC다.

- `support_cases`: 접수 경로(`report`, `application`, `form`, `email`)·원본 ID의 고유 키, 원본/대상 SHA-256, DB에서 조회한 요청자와 대상 관계, 판단 버전과 상태, 수정 값, 검증 결과, 명령 ID 및 revision별 누적 판단 이력을 저장한다. 원문 이메일·증빙·인증키를 복제하지 않는다. 연결된 원본·요청자·가게가 삭제되면 기록과 발송 이력이 함께 삭제된다. 외부 폼·이메일에는 검증되지 않은 사용자 관계를 연결하지 않는다.
- `support_case_deliveries`: `(case_id, revision, channel)` 고유 키로 결과 알림 대기를 기록한다. `pending → sending → sent`이며 결과 불명 또는 발송 중 만료는 `review`로 둔다. 수신 주소나 본문은 저장하지 않는다.
- 두 테이블은 RLS 활성화 및 공개 역할 권한 제거 상태다. 서비스 역할만 접근하며 공개 조회 정책은 의도적으로 두지 않는다. RPC도 `SECURITY INVOKER`, 고정된 빈 `search_path`, 서비스 역할 전용 실행 권한을 사용한다.
- `register_support_case(source, source_id)`는 중복 접수를 재사용하고 DB에서 원본과 대상을 읽는다. `resolve_support_case`는 예상 revision·명령 UUID로 잠금을 획득하고 가게 수정/신청 심사·판단 기록·결과 알림 대기를 같은 트랜잭션으로 저장한다. 서비스 역할로 확인 결과를 제출할 서버가 필요하며, 사용자 본문을 검증 증거로 전달해서는 안 된다.
- `refresh_support_case`는 미완료 접수의 변경된 원본/대상을 다시 읽고 이전 증거를 지운다. 이미 끝난 접수는 재개하지 않는다. 원본이 수동 완료되면 추가 보완·재시도 판단도 거부한다. `claim_support_case_delivery`와 `finish_support_case_delivery`는 발송 소유권과 외부 발송 ID를 검사한다. 최신 판단으로 대체된 대기 알림은 claim하지 않는다. 이 RPC들은 외부 메시지를 직접 발송하지 않는다.
- 현재 수정 허용 범위는 기존 소유자가 작성한 `fix_info` 제보의 이름·설명·전화·영업시간이다. 사업자 승인은 최신 국세청 진위·영업 상태, 독립적인 권한 확인, 증빙 및 동의가 필요하고 기존 승인 RPC를 `force=false`로 호출한다. `support-process` 서버와 Apps Script의 5분 예약 작업이 연결됐다. 첫 사업자 신청은 관리 권한 확인까지 보완 상태로 유지한다.

추가 마이그레이션 `20261119100529_support_automation_dispatch.sql`, `20261119101149_support_delivery_retry.sql`, `20261119101824_support_app_dispatch_search_path.sql`은 처리 후보 조회, 앱 알림 원자적 전달, 지연 재시도 및 개업일자 보완을 제공한다. 앱 알림 래퍼만 기존 큐 함수 호환을 위해 `search_path=public,pg_temp`를 사용한다. 두 SQL 회귀 검증은 개발·운영에서 통과했고 테스트 변경은 롤백했다. 운영 이력 번호와 적용 범위는 [처리 계획](./plans/20261119-support-auto-resolution.md)을 따른다.

| 테이블                  | 대상      | 정책                                                        |
| ----------------------- | --------- | ----------------------------------------------------------- |
| `shops`                 | 전체      | `status = 'active'`인 샵만 SELECT 가능                      |
| `reports`               | 인증 유저 | INSERT 시 `auth.uid() IS NOT NULL AND auth.uid() = user_id` |
| `wishlists`             | 인증 유저 | `auth.uid() = user_id`인 행만 모든 작업 가능                |
| `user_profiles`         | 본인      | `auth.uid() = id`인 행만 SELECT/UPDATE 가능                 |
| `user_profiles`         | 어드민    | `app_metadata.role = 'admin'`이면 모든 작업 가능            |
| `gacha_products`        | 전체      | `status = 'active'`인 상품만 SELECT 가능                    |
| `gacha_product_sources` | 어드민    | 수집 원천 데이터는 어드민만 조회/관리 가능                  |
| `gacha_product_name_candidates` | 어드민 | 한국어명 후보는 어드민만 조회/관리 가능                    |
| `shop_gacha_products`   | 전체      | 샵별 상품 보유 정보 SELECT 가능                             |
| `shop_gacha_products`   | 인증 유저 | 본인이 제보한 행만 INSERT/UPDATE 가능                       |

관리자 작업(`approve`, `reject` 등)은 `SUPABASE_SERVICE_ROLE_KEY`를 사용하는 서버 클라이언트로 RLS를 우회합니다.

## 인덱스

| 인덱스                                         | 대상                                                           | 용도                            |
| ---------------------------------------------- | -------------------------------------------------------------- | ------------------------------- |
| `shops_status_idx`                             | `shops(status)`                                                | 상태 필터링                     |
| `shops_tags_idx`                               | `shops(tags)` GIN                                              | 태그 검색                       |
| `reports_status_idx`                           | `reports(status)`                                              | 상태 필터링                     |
| `reports_user_id_idx`                          | `reports(user_id)`                                             | 유저별 제보 조회                |
| `wishlists_user_id_idx`                        | `wishlists(user_id)`                                           | 유저 찜 목록 조회               |
| `user_profiles_role_idx`                       | `user_profiles(role)`                                          | 역할 기반 조회                  |
| `gacha_products_jan_code_key`                  | `gacha_products(jan_code)`                                     | JAN 기준 중복 방지              |
| `gacha_products_manufacturer_product_code_key` | `gacha_products(manufacturer, product_code)`                   | 제조사 상품 코드 기준 중복 방지 |
| `gacha_products_fallback_key`                  | `gacha_products(manufacturer, normalized_name, release_month)` | fallback 중복 방지              |
| `gacha_products_search_idx`                    | `gacha_products` GIN                                           | 상품 검색                       |
| `gacha_product_sources_source_key`             | `gacha_product_sources(source_name, source_product_key)`       | 출처별 중복 방지                |
| `gacha_product_name_candidates_primary_key`    | `gacha_product_name_candidates(product_id, locale)`            | 대표 한국어명 중복 방지         |
| `shop_gacha_products_shop_id_idx`              | `shop_gacha_products(shop_id)`                                 | 샵별 보유 상품 조회             |

### `shop_external_profiles` — 매장별 외부 프로필과 수집 연결 상태

승인 후 dev/prod에 적용한 migration `20261204005020_shop_external_profiles.sql`과 등록 방어 보완 `20261204005022_shop_profile_registration_guard.sql`로 관리한다. `(shop_id,provider)` 복합 PK로 현재 네이버/Instagram 연결·동일성 근거·재확인 시점·수집 접근 상태를 관리한다. 테이블은 RLS + anon/authenticated 권한 제거로 비공개이며, 공개 조회는 서버 전용 `get_shop_external_profiles(uuid)`가 verified 필드만 반환한다.

`register_collected_shop_with_profiles(jsonb)`는 신규 수집 매장과 두 공급자 연결 대기 행을 같은 트랜잭션에 생성한다. 기존 사업자/관리자 수동 결정과 거절 상태는 자동 수집이 덮어쓰지 않는다. 네이버 고유 ID 변경은 검수로 보류하며, 동일 Instagram 계정의 복수 매장 연결은 허용한다. `content_retry_at`은 Meta 조회 불가 재시도이며 프로필 동일성 확인 시각과 분리한다. `metadata_checked_at`은 이름/소개/이미지 조회 시각이며 사업자 인증과 무관하다.

검토 보완 migration `20261204064254_shop_profile_review_guards.sql`, `20261204064447_shop_profile_retry_replay_guard.sql`은 Unicode NFKC 정규화와 주소 문자·숫자·하이픈 토큰 경계를 TS/SQL에서 일치시킨다. `shop_profile_identity(text,boolean)`는 service_role 전용이다. 저장 함수의 `stale`은 새 성공·보류·재시도 상태보다 오래된 응답을 뜻하며 승인으로 취급하지 않는다. 재시도 RPC는 선택적 `p_observed_at`을 받는 5인자 서명으로 바뀌었고 기존 4인자 호출도 기본값으로 지원한다. 최신 확인/갱신보다 오래된 실패는 기존 상태를 변경하지 않는다. Collector Instagram 공개는 verified 네이버 부모와 같은 source URL을 요구하며 수동 연결은 독립적으로 유지한다.
