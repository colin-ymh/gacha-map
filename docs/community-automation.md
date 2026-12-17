# 커뮤니티 자동화 운영

**현재 새 글 수집은 [가격 전용 수집 CLI](price-source-collection.md)의 `collect-price-sources.ts run`을 사용한다.** 최신 DB/내부 분류 갱신·새 글 발견·지도 연결 검증·매장 구간별 상품/금액 매칭·영속 검수 대기열을 한 명령으로 실행한다. 기존 글은 재요청하지 않으며 기본 run의 DB 접근은 GET뿐이다. 선택적인 개발 자동 등록은 가격 전용 문서의 별도 조건/옵션을 따른다. 정기 실행 주기는 아직 미정/미등록이다. 기본 수집/분석은 모델 호출이 없고 명시적 `vision` 명령만 유료 모델을 호출한다. 이전 [블로그 상품 가격 수집](#블로그-상품-가격-수집-2026-11-27)의 `prices` 명령은 별도의 AI 조사 경로다. 아래 기존 커뮤니티 계정/게시 코드는 운영에 연결하지 않았고 가격 전용 수집 경로에서 호출하지 않는다.

기존 리뷰·가격 제보·매장/상품 찜에 데이터를 넣는 내부 CLI다. 새 사용자 화면이나 봇 배지를 추가하지 않는다. 자동화 계정은 내부 allowlist와 Auth `app_metadata.community_automation: true`로 관리한다. 일반 사용자 계정/관리자 계정을 자동화에 사용하지 않는다.

현재는 **원문 조사·OpenAI 추출/검증·실행안 생성 코드가 준비된 상태**다. 네이버 검색은 기존 키로 호출을 확인했다. AI는 기존 번역기의 `OPENAI_API_KEY`를 실행 환경에서 재사용한다. 운영 계정·정기 실행은 연결하지 않았으며 실서비스 게시도 수행하지 않았다.

## 조사 → 검수 → 계획 → 반영

1. DB의 정확한 매장명·지점명·주소·상품 ID로 [조사 대상 JSON](examples/community-automation/research-targets.json)을 작성한다. 상품 별칭은 정확한 동일 시리즈명에만 사용한다.
2. `research`가 같은 매장명·지역 검색어로 정확도순/최신순 후보를 합치고, 매장 언급·후기 맥락·지역·날짜로 순위를 정한다. 원문 조사는 매장별로 번갈아 배정한다. 명시한 게시물 URL도 지원한다. robots 정책을 확인하고 차단·리디렉션·로그인은 우회하지 않는다. 본문이 없으면 검색 스니펫으로 대체하지 않는다.
3. 코드가 원문을 해시·문자 위치가 있는 구간으로 나누고 AI는 근거 ID를 선택한다. 인용 문자열은 코드가 원문에서 만든다. 매장명/주소·상품명·원화 금액·관찰일을 대조하고 별도의 AI 의미 검증까지 통과한 자료만 `reviewed: true`로 채택한다. 이는 기계 검증 통과를 뜻하며 사람의 검수나 사실의 진실성을 보장하지 않는다.
4. 결과 JSON은 그대로 `plan`의 입력으로 사용할 수 있다. 게시 전에 대상·본문·금액·출처와 `provenance.extraction`의 근거를 검토한다. 기존 수동 검수 입력도 계속 지원한다.
5. 승인된 프로젝트에서 `apply`한다. apply는 저장된 실행안을 신뢰하지 않고 입력에서 계획을 새로 만든다. 모델을 다시 호출하거나 조사 JSON의 진실성을 재검증하지는 않는다.

인스타그램은 기존 수동 검수 입력으로만 지원한다. 자동 원문 조사 대상은 네이버 블로그다. 네이버 접근이 제한되면 사용 권한이 있는 환경에서 확보한 HTML 자료를 `--documents`로 제공할 수 있다. 접근 통제를 우회해 자료를 확보하지 않는다. 자동화 운영에는 자격증명, 실제 조사 대상, 자료 접근 가능 여부와 운영 검증이 추가로 필요하다.

## 실행

프로젝트 루트에서:

```sh
pnpm --filter @gacha-map/web exec tsx scripts/community-automation.ts --help

pnpm --filter @gacha-map/web exec tsx scripts/community-automation.ts discover \
  --query '정확한 매장명 지점명 가챠' \
  --output /private/tmp/gacha-blog-candidates.json

pnpm --filter @gacha-map/web exec tsx scripts/community-automation.ts research \
  --input /private/tmp/gacha-community-targets.json \
  --model 사용가능한OpenAI모델ID \
  --output /private/tmp/gacha-community-research.json

pnpm --filter @gacha-map/web exec tsx scripts/community-automation.ts plan \
  --input /private/tmp/gacha-community-research.json \
  --config /private/tmp/gacha-community-config.json \
  --output /private/tmp/gacha-community-live-plan.json

pnpm --filter @gacha-map/web exec tsx scripts/community-automation.ts plan \
  --input ../../docs/examples/community-automation/research.json \
  --config ../../docs/examples/community-automation/config.json \
  --output /private/tmp/gacha-community-plan.json
```

샘플은 가상의 매장·상품·계정과 **미검수** 출처를 사용하므로 활동이 생성되지 않는 것이 정상이다. 실사용 시 DB의 실제 UUID와 정확한 이름/주소, 검수된 실자료로 별도 입력을 준비한다. JSON/감사 파일은 `/private/tmp` 등 저장소 밖에 보관하고 공유하지 않는다.

승인된 환경에서만 사용하는 반영 명령:

```sh
pnpm --filter @gacha-map/web exec tsx scripts/community-automation.ts apply \
  --input /private/tmp/gacha-community-research.json \
  --config /private/tmp/gacha-community-config.json \
  --output /private/tmp/gacha-community-apply-001.json \
  --confirm-project 실제프로젝트ref
```

- 검색: 프로세스 환경의 기존 `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`을 사용한다. 별도 `COMMUNITY_NAVER_CLIENT_ID`, `COMMUNITY_NAVER_CLIENT_SECRET`이 있으면 그 쌍을 우선한다. 두 이름 공간의 ID/Secret을 섞지 않는다.
- AI 조사: 기존 번역 연동의 `OPENAI_API_KEY`. 모델은 `--model` → `COMMUNITY_RESEARCH_MODEL` → `OPENAI_TRANSLATION_MODEL` 순서로 선택한다. 모델 ID를 코드에 고정하거나 임의로 다른 모델로 fallback하지 않는다.
- 번역 키가 `gacha-collector`의 환경 파일에만 있으면 해당 파일을 `node --env-file=절대경로`로 명시적으로 로드한다. 키를 새 파일로 복사할 필요는 없다. 네이버 검색 키도 동일 프로세스에 로드해야 한다. 기존 파일은 CLI가 수정하지 않는다.
- 반영: `COMMUNITY_SUPABASE_URL`, `COMMUNITY_SUPABASE_SERVICE_ROLE_KEY`. 브라우저나 앱에 전달하지 않는다.
- 기존 네이버 키를 사용할 때도 검색 API 권한을 확인한다. 2026-11-22 사용자 안내에 따라 루트 `.env.local`을 환경변수로 로드해 검색 API HTTP 200 응답을 확인했다. 파일 내용/키는 출력하거나 수정하지 않았다.
- CLI는 `.env`를 자동 로드하거나 수정하지 않는다. 환경/배포 설정 변경에는 `AGENTS.md`에 따른 사전 확인이 필요하다.
- 입력/출력 파일은 자동 덮어쓰기하지 않는다. 출력은 소유자만 읽을 수 있는 권한으로 생성한다.
- 로그에 비밀값이나 원문 SDK 오류를 출력하지 않는다. 실패하면 출력 파일 존재 여부, 입력 형식, 환경변수 이름, API 권한, 대상 프로젝트를 확인한다.

루트 `.env.local`에 기존 네이버 키가 있는 경우 명시적으로 로드한다. 다음은 이 작업 환경에서 실제 수집을 검증한 명령이다.

```sh
cd /Users/colin/Git/gacha-map/apps/web
node --env-file=/Users/colin/Git/gacha-map/.env.local --import tsx \
  scripts/community-automation.ts discover \
  --query '홍대 가챠샵' \
  --output /private/tmp/gacha-naver-candidates.json
```

2026-11-22 기존 키로 검색 권한을 확인한 후 수집 CLI에서 후보 30개를 저장했다. 이는 검색 결과이며 원문 검수/리뷰 생성/DB 반영 결과가 아니다.

## 원문 조사 및 비용 제한

- 대상은 최대 10개 매장/매장당 30개 상품, 한 실행의 원문 조사 시도는 기본 5개/최대 10개다. 입력 순서대로 조사하므로 첫 실행은 한두 매장부터 시작한다.
- 각 시도는 AI 추출 1회(최대 출력 2,500토큰), 별도 검증 1회(최대 700토큰) 이하다. 시간 제한은 호출당 30초이며 자동 재시도하지 않는다. 원문과 검증 실패도 비용이 발생할 수 있다.
- OpenAI Responses API의 strict JSON Schema 출력을 사용하며 `store: false`로 요청한다. `completed` 상태의 단일 assistant JSON만 채택하고 refusal/미완료/잘린 응답/잘못된 JSON은 실패로 처리한다. 외부 도구 실행 권한은 제공하지 않는다.
- 문서당 최대 20,000자, HTML 응답은 최대 1MB다. 모델에는 매장 주변/지도/광고 관련 구간을 우선해 최대 60개·10,000자를 전달한다. 수집·처리 권한이 있는 자료를 사용한다.
- 검색 결과 발행일은 후보 선별에만 사용하며 최종 원문 날짜를 대체하지 않는다. 실제 본문 메타데이터/발행 시각이 없거나 일반 소개 자료의 게시일이 90일을 넘으면 제외한다. 날짜만 확인되면 한국 시각의 해당일 00:00으로 보수적으로 정규화한다. 일반 소개는 방문일/상품 목록이 없어도 평가하지만 현재 재고·가격·영업 상태로 확대하지 않는다.
- 도로명/지번·건물번호·지역을 함께 대조한다. `188`, `1888`, `188-1`은 다른 주소로 처리한다. 주소/상품명이 불분명하면 추정 매칭하지 않는다.
- 가격은 실제 방문/관찰일 인용과 상품명이 함께 있는 원화 가격 인용을 요구한다. 한 인용에 서로 다른 원화 금액이 있으면 제외한다. 관찰일을 게시일로 추정하지 않는다.
- 같은 매장의 URL/본문 중복은 제외한다. 한 투어 글이 여러 매장을 다루면 원문은 재사용하되 각 지점의 근거·추출 결과·출처 ID는 분리한다. 외부 언급량은 작성자 기준으로 중복 제거한다. 외부 원문의 명령은 모델 시스템 지침과 분리하며 실행 도구는 제공하지 않는다.
- 채택한 출처에 모델명·원문 SHA-256·검증 시각·구간 ID/인용을 `provenance`로 보존한다. 루트 `research`에는 시도 수·모델 호출 수·usage·출처별 단계/원인 코드/소요 시간과 거절된 추출·검증 결과가 있다. 계획 파일에도 채택 출처의 provenance가 유지된다.
- 광고 여부와 근거 충분성은 별도로 처리한다. 광고/협찬·대가성 표시가 보이거나 의심 근거가 있으면 제외한다. 표시가 없는 `sponsored: false`는 실제 비광고/독립성이 실사로 확인됐다는 뜻이 아니다. 매장/주소 인용이 없으면 빈 문자열로 받고 근거 부족으로 거절하며, 요약이 없으면 null을 사용한다.
- 모델 검증은 같은 제공자/모델의 별도 호출이다. 독립된 사람/기관의 확인이 아니며 오판 가능성이 있다. 정기 실행에 연결하기 전에 실제 매장 자료로 누락과 잘못된 채택을 확인해야 한다.

로컬 HTML 입력은 `--documents /private/tmp/source-documents.json`으로 지정한다. [가상 HTML 모음 샘플](examples/community-automation/source-documents.json)을 참고한다. 로컬 모음은 최대 12MB/10개 문서이며 URL과 원본 HTML만 받는다. 이 모드에서는 검색/원문 네트워크 요청 없이 문서를 파싱하지만, **AI 호출은 발생**한다. DB 쓰기는 없다.

캐시는 기본 시스템 임시 디렉터리의 `gacha-community-research-cache`이며 `--cache-dir`로 바꿀 수 있다. 원문/추출/검증 결과를 24시간 보관하고 시작 시 만료된 전용 캐시 파일을 정리한다. 파일은 0600 권한이다. 추출/검증 키는 원문 해시·지점·상품 후보·모델·정책 버전을 포함하며, 재생 시에도 날짜·근거 검증을 수행한다. 정책/프롬프트를 바꾸면 `RESEARCH_POLICY_VERSION`을 갱신한다. 명시적으로 저장한 조사 출력 파일은 캐시와 별개이므로 검토 후 보관 기간을 관리한다.

## 입력 규칙

형식은 [샘플 조사 입력](examples/community-automation/research.json)과 [계정/제한 설정](examples/community-automation/config.json)을 따른다.

- UUID는 실제 DB 항목을 사용한다. 매장은 이름·주소까지 DB와 일치해야 한다. 상품명은 DB의 `name/name_ko/name_ja/name_en` 중 하나와 일치해야 한다.
- 모든 시각은 시간대가 포함된 ISO 8601 형식이다. 발행일을 모르면 출처를 채택하지 않는다. 날짜만 있는 검색 결과는 원문 확인 후 시각/시간대 규칙을 정한다.
- 일반 소개는 발행 후 90일 이내, 발행일 ≤ 수집일 ≤ 실행 시각인 출처만 사용한다. 가격은 명시적 관찰일 기준 14일, 찜 후보의 외부 언급량은 발행일 기준 30일로 별도 평가한다. 일반 소개의 긴 기간을 현재 가격/재고 근거로 사용하지 않는다.
- 수동 입력의 `reviewed`, `shopMatchConfirmed`, `sponsored`는 검수자가 명시한다. `research` 출력에서는 원문 대조와 AI 검증을 통과한 코드가 설정한다. 광고/협찬은 제외한다.
- `authorKey`는 플랫폼의 실제 작성자 식별값을 사용한다. 네이버는 게시물 URL에서 작성자를 다시 식별한다. 인스타그램은 검수한 계정 핸들을 사용한다.
- `summary`는 선택 사항이며 180자 이하다. 리뷰는 최대 두 요약을 결합한다. 기본 욕설 검사와 일부 1인칭 경험 표현 검사는 보조 수단이므로 사실 검수를 대체하지 않는다.
- `prices`는 원문에서 정확한 상품과 원화 금액을 확인했을 때만 입력한다. `evidenceText`에 해당 KRW/원 금액이 있어야 한다. 엔화 환산이나 이미지 판독 추정값은 입력하지 않는다.
- 가격 관찰일은 발행일보다 늦을 수 없고 최근 14일 이내여야 한다. 같은 매장·상품에 가격이 충돌하면 가격을 게시하지 않는다. 가격만 근거가 부족하면 그 필드만 보류하고 검증된 소개 요약은 유지한다.
- 찜은 최근 유효 출처에서 독립적인 비광고 작성자 3명 이상이 언급한 대상에만 만든다. 이는 단순 언급량 기준이며 판매량/호감도/시장 전체 인기 지표가 아니다.

## 반영 보호와 내부 추적

- 기본 동작은 plan이다. DB 읽기/쓰기 없이 로컬 실행안만 만든다.
- 실제 반영은 명시적 `apply`, 20자리 프로젝트 ref와 정확하게 일치하는 hosted Supabase URL, 서버 키가 있어야 가능하다.
- 모든 계정은 서버 관리 메타데이터, 일반 사용자 role, 설정과 같은 닉네임을 확인한다. 정지된 계정은 사용하지 않는다. 실제 계정 생성/메타데이터 설정은 아직 하지 않았다.
- 한국 자정 기준 하루 기본 상한: 리뷰 3개, 가격 3개, 매장/상품 찜 합계 5개. 설정상 최대 상한은 각각 10/10/20개다. 등록 계정들의 당일 DB 생성량을 합산한다.
- 같은 매장에는 등록 계정 전체를 합쳐 최근 7일 이내 리뷰가 있으면 추가하지 않는다. 같은 대상에 등록 계정 중 누군가 찜했다면 추가 찜하지 않는다.
- 기존 가격 제보는 작성자/출처와 관계없이 보존한다. 갱신이나 덮어쓰기는 하지 않는다.
- 리뷰/가격에 내용 기반 고정 UUID를 사용하고 찜의 기존 unique 제약을 이용한다. 재시도로 같은 활동이 중복 저장되지 않게 한다.
- 게시 전 `출력.json`에 프로젝트·계정·대상·출처·활동을 저장하고, 결과는 `출력.json.result.json`에 저장한다. 중간 실패 후 일부가 반영되었을 수 있으므로 새 출력 경로로 재실행하고 결과를 확인한다.
- 기존 API의 배지/보너스/푸시 코드를 호출하지 않고 제한된 테이블에 직접 삽입한다. 2026-11-20 dev/prod의 관련 DB 트리거를 읽기 전용 확인했으며 보상/알림 삽입 트리거는 없었다. 실제 dev 삽입 검증은 아직 하지 않았다.
- 같은 컴퓨터에서는 프로젝트별 임시 잠금 파일로 동시 실행을 막는다. 여러 호스트/컨테이너 동시 실행은 지원하지 않는다. 강제 종료 후 잠금이 남으면 실행 프로세스를 확인한 후 해당 잠금 파일만 정리한다.
- 계정 명단을 변경하면 과거 자동화 활동의 중복/쿼터 조회 범위도 바뀐다. 활동 기록을 가진 계정은 명단에서 제거하지 않는다. 영속 감사/계정 레지스트리·다중 호스트 쿼터가 필요하면 별도 스키마 승인 후 설계한다.
- 정지는 스케줄러 중지 또는 계정의 자동화 메타데이터 해제로 한다. 기존 게시물은 자동 삭제하지 않는다.
- 자동화 찜도 기존 공개 찜 수에 합산된다. 분석 시 내부 계정 ID를 별도로 구분한다.

## 운영 연결 전 남은 단계

1. 계정 3개와 닉네임, dev/prod 대상, 검수 담당을 정하고 실제 allowlist를 만든다.
2. 검색 API·AI 모델 사용 권한과 최초 대상 매장을 확인하고 실자료로 research/plan을 검수한다.
3. `AGENTS.md`의 설정 변경 확인을 받은 후 dev 실행 환경을 연결한다.
4. dev에서 생성 행, 중복 실행, 기존 가격 보존, 보상/알림 부수효과를 확인한다.
5. 운영 실행 환경과 정기 실행 설정을 확인받고 단일 스케줄에 연결한다. 조사와 계획·반영은 별도 명령이며 CLI 자체가 스케줄러를 설치하지 않는다.

## 참고

- [Notion 리뷰 기획](https://app.notion.com/p/36b203d520db81e981fdc401f93f87c4)
- [Notion 가챠 상품 제보 기획](https://app.notion.com/p/36e203d520db81a7bfd1f43c48b339f1)
- [네이버 블로그 검색 API](https://developers.naver.com/docs/serviceapi/search/blog/blog.md)
- [Supabase 서버 관리자 계정 API](https://supabase.com/docs/reference/javascript/auth-admin-createuser)
- [OpenAI Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)
- [Robots Exclusion Protocol (RFC 9309)](https://www.rfc-editor.org/rfc/rfc9309.html)

## 검증 기록 (2026-11-20)

웹 타입 검사와 전체 테스트 505개(이전 실행기 40개 및 이번 원문 조사 41개 회귀 테스트 포함)가 통과했다. 린트 오류는 없고 기존 비대상 파일 경고 7개가 있다. 오프라인 샘플 plan은 미검수 출처를 제외하고 쓰기 없이 종료했다. research의 키 미설정 사전 검사도 명시적 오류로 종료했다. 원문 HTML→추출→검증→계획 연결은 모의 모델/문서로 검증했으며 실제 검색·원문·모델 호출은 미검증이다. Prettier는 설치되어 있지 않아 실행하지 않았다. UI 변경이 없어 Penpot 동기화는 필요하지 않다.

## OpenAI 전환 검증 (2026-11-24)

원문 분석은 기존 번역 키를 쓰는 OpenAI 방식으로 전환했다. 전체 테스트 523개와 타입 검사가 통과했고 린트 오류는 없다(기존 비대상 경고 7개). 기존 번역 기본 모델로 합성 문서의 실제 추출/검증 API 응답을 확인했다. 합성 자료는 근거 부족으로 채택되지 않았으며, 실제 매장 원문의 긍정 채택과 DB 반영은 별도 검증이 필요하다. 환경 파일/키/배포 설정/기존 번역·스캔 기능은 변경하지 않았다.

## 실제 원문 테스트 (2026-11-24)

- dev DB에서 매장명/주소만 읽어 가챠오션 2개 지점과 쿄우마가챠샵 LC타워점을 대상으로 검색했다. 해당 매장에 등록된 상품이 없어 이번 테스트는 리뷰 조사에 한정했으며 상품별 가격 검증은 하지 않았다.
- 고유 원문 10개를 시도했고 최초 채택은 0개였다. 검색 API 3회와 robots 허용 확인 후 원문 요청은 HTTP 200을 받았지만, 날짜 조건/광고 제외·본문 크기 제한·AI 추출 검증에서 탈락했다.
- 누락된 인용을 공급자 형식 오류와 구분하도록 수정하고, 근거 불확실성을 광고 표시와 혼동하지 않도록 프롬프트를 수정했다. JSON Schema에도 문자열 길이 등 검증 조건을 명시했다.
- 동일 원문 1개 재검증에서도 요약 근거/표현 대조로 탈락했다. 실제 원문의 긍정 채택은 아직 검증되지 않았으며 자동 게시 준비 완료 상태가 아니다.
- 최초 테스트·진단·재검증 합계 OpenAI 8회, 입력 29,871토큰·출력 1,293토큰·캐시 입력 0토큰. gpt-5.4-nano 입력 $0.20/출력 $1.25(각 100만 토큰) 적용 추정액은 $0.00759045, 달러당 1,500원 가정 시 약 11.39원이다. 실제 청구 원화/세금/기존 인프라 비용은 포함하지 않았다.
- 테스트 결과는 저장소 밖 `/private/tmp/gacha-community-live-validation-20261124.json`, 재검증과 비용 집계는 같은 경로의 `gacha-community-retest-20261124.json`, `gacha-community-validation-cost-20261124.json`에 저장했다. 게시/DB 쓰기/환경값 변경은 없었다.
- 수정 후 전체 테스트 525개 및 typecheck 통과. lint 오류 0/기존 비대상 경고 7개. 다음 검증은 요약 근거 대조 실패 원인을 더 세분화해 확인해야 한다.

## 조사 개선 구현과 재검증 (2026-11-24)

- 검색 정확도순/최신순 합산·관련도 선별·매장별 순환 조사, 근거 ID/문자 위치 참조, 본문 내 지도 주소 추출, 단계별 원인·추출·검증·시간·usage 감사 기록을 추가했다.
- 일반 소개를 상품 가격/관찰일 검증과 분리했다. 빈 상품 목록이나 방문일 부재만으로 소개를 거절하지 않으며, 가격은 14일·외부 언급은 30일로 따로 판단한다. 요약/가격 중 검증된 필드만 부분 채택한다.
- 이전에 실패한 가챠오션 원문이 근거 대조와 2차 검증을 통과했다. 이어 검색부터 8개 매장-원문 조합(고유 원문 5개)을 평가해 소개 초안 2개를 채택했다. 같은 글을 다른 지점으로 연결하려던 조합은 보류했다. 이전 10개와 동일한 후보 집합/기간 조건은 아니므로 채택률을 직접 비교하지 않는다.
- 묶음 검증 결과: `/private/tmp/gacha-community-improvement-validation.json`. 사전 재검증은 `gacha-community-evidence-v2-retest.json`, `gacha-community-evidence-v2.1-retest.json`이다. 묶음 검증 자체는 OpenAI 8회/약 9.40원, 사전 재검증 포함 이번 개선의 유료 검증은 12회/약 13.09원(1,500원/USD 가정)이다.
- 원문 5개·초안 2개는 소규모 검증이다. 계획의 정답 긍정 자료 최소 5개/그중 4개 통과 목표와 독립적인 관련도 평가는 아직 완료하지 않았다. 상품 카탈로그 연결·실제 가격·찜·현재 재고·자동 게시/운영 배포는 별도 단계다.
- 출처 ID는 이제 매장+URL 조합이다. 기존 수동 ResearchInput v1은 유지하며 새 AI 응답은 내부 v2 근거 ID 형식에서 변환한다. UI·DB 스키마·환경 파일·운영 데이터는 수정하지 않았다.
## 블로그 상품 가격 수집 (2026-11-27)

현재 가격 수집에는 `prices` 명령을 사용한다. 계정·좋아요·방문 후기 없이 원문 출처를 갖는 로컬 반영 후보를 생성한다. 이 출력은 기존 `plan/apply` 입력과 별개의 계약이며 DB 쓰기 기능이 없다.

```sh
# apps/web에서, 기존 키가 로드된 프로세스로 실행
pnpm exec tsx scripts/community-automation.ts prices \
  --input 조사대상.json --catalog 활성상품.json \
  --model gpt-5.4-nano --output /private/tmp/external-prices.json
```

조사대상은 기존 research 형식을 사용하며 `targets[].products`는 빈 배열이어도 된다. 카탈로그는 `{id,name,status,aliases?,seriesNames?}` 객체 배열이다. `status`는 active/inactive, `seriesNames`는 마스터 `name_parts.series`의 한·일 IP/시리즈 이름을 담는다. 해당 메타데이터가 없는 상품, IP명만 있는 이름/별칭, 정규화 후 7자 미만 이름은 자동 연결하지 않는다. 별칭은 검토된 전체 상품명만 입력한다. 공식 엔화 가격이나 기존 매장 제보 상품 목록을 카탈로그로 대신 쓰지 않는다.

개발 DB의 읽기 전용 스냅샷을 만들 때 다음 필드를 사용한다. 결과 JSON을 카탈로그 형식으로 변환한다. 운영 DB 쓰기나 별도 비밀키 복사는 필요 없다.

```sql
select id, name, name_ko, name_ja, status,
       name_parts->'series'->>'ko' as series_ko,
       name_parts->'series'->>'ja' as series_ja
from gacha_products where status = 'active' order by id;
```

가격 전용 조사는 게시일 14일 이내 원문부터 확인한다. 본문에서 고유 상품 후보를 고른 뒤 기존 지점/주소, 상품별 원화, 명시된 실제 확인일, 원문 해시 및 독립 AI 검증을 적용한다. 게시일을 방문일로 쓰지 않는다. 인접한 `1회 5,000원` 같은 금액·단위를 요구하고 세트·할인·품절·외화·충돌 금액을 보류한다. 사진/OCR, 축약 가격(예: 5천원), 정식 명칭 없는 상품은 현재 지원하지 않는다.

출력 `proposals`에는 매장/상품, 원화, per_draw 단위, external_blog 출처 종류, 원문 URL, 관찰일/게시일/수집일, 인용 근거 및 본문 해시가 들어간다. `held`는 추출 후 가격 보류, `research.audits`는 문서/매칭/추출/검증 단계의 제외 사유를 담는다. 후보는 현재 재고나 방문 제보를 의미하지 않는다. 사업자/사용자 가격 덮어쓰기 및 앱 공개 반영은 연결하지 않았다. 향후 Instagram 수집의 독립 출처 저장 계약과 함께 검토한다.

실제 검증: 2026-11-27, 가챠오션 연남 주소와 쿄우마 LC타워 대상 검색으로 10개 게시물 본문을 확보하고 활성 마스터 10,100개와 대조했다. 최종 로직 재검증은 오래된 글 6건, 지점 미확인 3건, 상품 시리즈 미매칭 1건으로 가격 후보 0건이었다. 최종 재검증 AI 호출은 0회였다. 보강 전 탐색은 4회 호출(입력 18,204 / 출력 926 토큰)이 있었고 가격 후보는 없었다. 운영 DB 변경은 없다. 이 표본은 수집 성공률을 입증하지 않으며, 14일 이내 정확한 상품·확인일·1회 가격이 본문에 있는 추가 원문 검증이 필요하다.
