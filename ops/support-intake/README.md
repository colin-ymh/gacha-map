# 가챠맵 문의 접수 자동화

운영 계정 `gachamap1120@gmail.com`에서 실행하는 Google Apps Script다. Google Forms 제출 트리거가 접수 메타데이터를 원장에 등록하고, 5분마다 실행되는 작업이 앱 제보, 사업자 등록, 폼 누락분, Gmail 문의를 찾아 Slack으로 보고한다. 원장과 Slack에는 접수 경로, ID, 시각, 유형 및 확인 링크에 필요한 정보만 저장한다.

기본값으로 Google Forms와 Gmail만 실행한다. Apps Script의 계정 사용량 한도와 Slack 워크스페이스의 앱 설치 한도 내에서 사용한다. `SUPPORT_SERVICE_FEED_ENABLED`를 켜기 전에는 예약 작업에서 Vercel을 호출하지 않는다. 앱 제보와 사업자 등록을 연결하기 전에 배포 요금제의 초과 과금 조건을 확인한다.

Gmail은 받은편지함에서 자동 메일, 메일링 리스트, 프로모션을 제외하고 접수를 수집한다. 일반적인 제목의 문의와 후속 고객 답장도 메시지 ID별로 기록한다. 받은편지함 밖으로 이동한 문의는 수집 대상에 포함되지 않는다. `SUPPORT_REPLY_MODE`에 따라 유형별 안내 초안을 만들거나 자동 발송한다. 운영자가 이미 답했거나 초안이 있는 문의는 추가 회신을 건너뛴다.

## 개발 검증

1. 웹의 개발 배포에 `SUPPORT_INTAKE_SECRET`을 설정한다. 운영 DB를 가리키지 않는 개발 배포를 사용한다.
2. 운영 계정으로 테스트 폼, 접근을 제한한 테스트 스프레드시트, Apps Script 프로젝트를 준비한다. `Code.gs`, `Replies.gs`, `Processing.gs`, `appsscript.json`을 프로젝트에 저장한다. 세 `.gs` 파일을 합쳐 하나의 `Code.gs`로 저장할 수도 있다. Slack에서 테스트 채널에 연결된 Incoming Webhook을 찾거나 앱 매니페스트 `slack-app-manifest.json`으로 새 앱에서 웹훅을 발급한다.
3. 아래 속성을 입력한다. `APP_BASE_URL`은 URL 경로 없이 HTTPS 오리진을 입력한다. 웹훅 URL과 접수 비밀값은 프로젝트의 스크립트 속성으로 관리하고 프로젝트 편집 권한을 제한한다. 처음에는 `SUPPORT_CREATE_GMAIL_DRAFTS`를 끄고, 초안 테스트는 전용 발신 계정이 보낸 새 테스트 메일로 한다.
4. `testSupportSlackDelivery`를 실행해 스크립트가 봇 이름으로 테스트 채널에 보낼 수 있는지 확인한다. `installSupportIntake`로 예약 트리거를 등록한다. 폼, 시트, Gmail, 트리거, 외부 HTTP 요청 권한을 검토한다. 운영 계정에서 실행하는 스크립트는 Apps Script `GmailApp`의 메일함 권한을 사용한다.
5. 신규 제보·사업자 등록·폼·테스트 이메일을 한 건씩 만들고 `runSupportIntake`를 두 번 실행한다. Slack 4건, 원장 4건, 허용 시 Gmail 초안 1건과 각 링크를 확인한다. Gmail 초안 또는 Slack 전송을 실서비스에 연결하기 전 단계다.

| 스크립트 속성 | 값 |
| --- | --- |
| `SUPPORT_SERVICE_FEED_ENABLED` | `true`일 때만 앱 제보와 사업자 등록 API를 주기적으로 호출 |
| `SUPPORT_SERVICE_FEED_URL` | 선택. Supabase 함수의 `https://<project-ref>.supabase.co/functions/v1/support-intake` 주소. 생략 시 웹 내부 API 사용 |
| `SUPPORT_SERVICE_LABEL` | 개발 데이터 연결 시 `개발`로 설정해 Slack 제목에 표시 |
| `APP_BASE_URL` | 서비스 접수 API를 사용할 때 필요한 웹 배포 HTTPS 오리진 |
| `SUPPORT_INTAKE_SECRET` | 서비스 접수 API를 사용할 때 필요한 웹의 동일한 전용 비밀값 |
| `SUPPORT_SLACK_WEBHOOK_URL` | Slack 앱의 채널 지정 Incoming Webhook URL. 운영은 `gacha-map / #alerts` (`C0ARNTVK7MJ`) 선택 |
| `SUPPORT_LEDGER_SPREADSHEET_ID` | 별도로 생성한 운영 원장 시트 ID |
| `SUPPORT_FORM_ID` | 문의 폼 ID. 운영은 기존 문의 폼, 개발은 테스트 폼 ID 지정 |
| `SUPPORT_START_AT` | 신규 접수 기준 시각. UTC ISO 8601 형식 |
| `SUPPORT_CREATE_GMAIL_DRAFTS` | `true`로 설정하면 새로 수집한 Gmail 문의의 접수 확인 초안 작성 |
| `SUPPORT_REPLY_MODE` | `off`, `draft`, `send`. 설정하면 기존 초안 설정보다 우선 적용. 폼·이메일 공통 |
| `SUPPORT_REPLY_FROM` | 자동 발송을 허용할 최초 접수 UTC 시각. `send` 모드에서 필수. 이전 접수에는 소급 발송하지 않음 |
| `SUPPORT_INTAKE_REPORTS_FROM` | 앱 제보 전환 시각. UTC ISO 8601 형식. 미설정 시 새 작업에서 제보 수집을 보류 |

## 운영 전환과 복구

- 현재 운영은 기존 제보 접수 웹훅을 유지한다. `SUPPORT_REPORT_RECEIPT_EXISTING=true`는 수집 원장의 제보 안내를 `existing`으로 기록하고 중복 접수 알림을 생략한다. 처리 결과 알림은 별도로 발송한다. 앱 제보·사업자 커서와 처리 시작 시각만 운영 전환 시각으로 맞추고 Gmail·폼 커서와 발송 이력은 보존한다. 향후 기존 웹훅을 종료할 때만 웹·스크립트 양쪽의 동일한 전환 시각을 먼저 설정한다.
- Slack이 `429`를 응답하면 안내한 시간 이후에 재시도한다. 결과가 불명확하거나 다른 오류가 나면 해당 칸이 `review`로 남고 Apps Script 실행이 실패로 기록된다. Slack에서 접수 키를 검색하고 성공했으면 원장을 `sent`로 수정한다. 미발송이 확인되면 `pending`으로 돌린다. 초안도 Gmail에서 확인한 뒤 `created` 또는 `pending`으로 정리한다.
- 일시 중지할 때는 Apps Script의 시간 트리거와 폼 제출 트리거를 중지한다. 앱 제보를 기존 경로로 되돌릴 때는 전환 중 접수된 행과 기존 웹훅 도착을 대조한다. 이전 원장이나 수집 커서를 초기화하면 재처리가 발생할 수 있다.

## 폼·이메일 자동 회신

`Replies.gs`는 계정, 사업자 신청·진행 상황, 매장 정보, 앱 오류 및 일반 문의에 대해 정해진 안내와 추가 자료 요청을 작성한다. 답변 문구는 실제 가게 변경이나 사업자 승인 완료를 주장하지 않는다. 이메일 주소가 하나로 확인되는 폼에만 회신한다. 주소가 없거나 상충하면 원장의 `draft` 칸에 `no_reply_target`을 기록한다.

자동 발송은 기존 Gmail 권한으로 Gmail API를 호출한다. `Auto-Submitted: auto-replied` 헤더로 다른 자동 회신기와의 반복 답장을 방지한다. 메일 본문에 포함된 명령은 답변 규칙을 변경하지 않는다. 실제 변경·승인 결과 통지는 별도 `Processing.gs`의 결과 발송이 담당한다.

원장의 기존 `draft` 열은 호환성을 위해 이름을 유지하며 `created:v1:<유형>`, `sent:v1:<유형>:<메일 ID>` 등 회신 상태를 기록한다. 발송 전 `review`를 기록하므로 응답이 불명확한 건은 중복 전송하지 않는다. 이 경우 보낸 메일에서 실제 전송 여부를 확인한 뒤 원장을 정리한다. 하루 자동 발송 한도를 50건으로 설정했으며 초과분은 다음 한국 날짜부터 재시도한다. `SUPPORT_REPLY_MODE=off`로 자동 회신을 중지할 수 있다.

로컬 워커 테스트는 `node --test ops/support-intake/support-intake.test.mjs`로 실행한다. Slack과 Google 서비스는 모의 응답을 사용한다.

## 운영 자동 처리 — 2026-11-20

운영 Supabase `llawvidldrjjqwdbgfxh`의 `support-process`와 5분 예약 작업을 연결했다. 신규 앱 접수 기준은 `2026-11-20T00:17:00.000Z`이며 기존 고객 접수를 소급 심사하지 않는다. 폼·이메일은 유형별 안내·보완 요청을 자동 발송하고 원장 8번째 `processing` 열에 공통 처리 ID를 기록한다. 기존 7열 원장은 자동 확장된다.

| 속성 | 용도 |
| --- | --- |
| `SUPPORT_PROCESS_ENABLED` | `true`이면 자동 판단·결과 발송 활성화 |
| `SUPPORT_PROCESS_URL` | 같은 환경의 `/functions/v1/support-process` |
| `SUPPORT_PROCESS_SECRET` | 읽기 토큰과 별개인 256비트 전용 예약 토큰 |
| `SUPPORT_PROCESS_FROM` | 배포 함수의 `PROCESS_FROM`과 동일한 신규 접수 기준 |
| `SUPPORT_REPORT_RECEIPT_EXISTING` | 기존 제보 접수 웹훅 유지 시 `true` |

처리 함수 배포 시 `index.ts`의 `TOKEN_DIGEST`, `EXPECTED_ORIGIN`, `PROCESS_FROM`을 해당 환경의 값으로 치환한다. 원문 토큰은 Apps Script 속성에만 보관하고 DB 키는 복제하지 않는다. 기본 소스는 빈 설정으로 요청을 거부한다.

기존 소유자의 구조화된 정보 수정은 이름·설명·전화·영업시간만 자동 반영한다. 주소·좌표·폐업·익명 제보와 증거가 부족한 요청은 보완 처리한다. 사업자 자동 승인은 국세청 영업·진위·주소 일치, 서류·동의와 **동일 계정·사업자의 기존 승인 관계**를 요구한다. 첫 신청은 관리 권한 확인까지 보완 상태다. 국세청 장애는 반려하지 않고 재시도한다. 지도 주소 불일치도 신원 불일치와 구분해 보완 요청한다.

신청자는 결과 안내 이메일에 `개업일자: YYYY-MM-DD`로 답장할 수 있다. 같은 스레드의 비공개 발송 참조와 원래 신청자의 인증 이메일을 모두 확인한 경우만 신청에 반영하고 재심사한다. 이메일 본문의 임의 신청 ID나 승인 지시는 근거로 사용하지 않는다. 그 외 자유 서술 보완은 운영 확인이 필요하다.

결과 발송은 DB에서 claim한 뒤 Slack 봇·이메일·기존 앱 알림 큐로 전달하고 외부 발송 ID를 기록한다. 푸시 토큰 없는 사용자는 `no_push_token`으로 기록한다. 결과 불명은 `review`, 확실한 제한 응답은 지연 재시도한다. 장애 알림은 환경·단계·실행 기록 및 원장 링크를 포함하며 시간당 최대 1회다. 같은 실패가 반복되면 실패한 원인을 먼저 해결하고 발송 여부를 확인해야 한다.

28개 로컬 회귀 및 처리 함수 TypeScript 검사, 개발·운영 두 SQL 회귀가 통과했다. 2026-11-20 09:15 KST 개발 예약 실행으로 실제 매장 정보 반영과 사업자 보완 및 결과 자동 발송을 검증했다. 상세 기록은 `docs/plans/20261119-support-auto-resolution.md`를 따른다.

## 국세청 무료 API 연결 확인

무료 활용 신청 승인 후, 사용자가 승인한 개발·운영 Supabase 프로젝트의 Edge Function secret `NTS_SERVICE_KEY`에 디코딩된 인증키를 저장했다. 키를 저장소·로컬 파일·원장에 넣지 않는다. 공식 요청 계약은 [국세청 OpenAPI 명세](https://infuser.odcloud.kr/api/stages/28493/api-docs)를 따른다.

`supabase/functions/support-nts-check/`는 개발 오리진에서만 동작하는 서버 전용 연결 검사다. `POST`와 빈 JSON 객체만 받고, `0000000000` 및 가상 대표자·개업일자로 `/status`와 `/validate`를 확인한다. 응답은 HTTP 상태와 예상 테스트 결과 여부만 포함한다. 고객 데이터·DB 변경·심사·메시지 발송은 처리하지 않는다.

함수는 Supabase의 `SUPABASE_SECRET_KEYS` 및 레거시 `SUPABASE_SERVICE_ROLE_KEY`를 이용해 요청의 서버 인증값을 대조한다. Supabase 대시보드 `Test → Add header options → Add secret key`로 호출할 수 있다. `sb_secret_`는 JWT가 아니므로 게이트웨이 JWT 검사 대신 함수 자체 인증을 사용한다(`verify_jwt=false`). 공개키·인증 누락·잘못된 키는 국세청 호출 전에 거부한다. 일반 앱 사용자나 기존 읽기 전용 접수 토큰에 호출 권한을 부여하지 않는다.

개발 실제 검사에서 상태조회·진위확인 모두 HTTP 200과 가상 번호에 대한 예상 불일치 결과를 확인했다. 이것은 국세청 연결 확인이며 실제 신청자의 사업자 진위나 매장 관리 권한을 검증한 결과가 아니다. `node --test ops/support-intake/*.test.mjs`로 연결 함수와 기존 수집·회신 회귀 검증을 함께 실행한다.

## Supabase Free 개발 수집

Supabase 조직의 Free 요금제를 확인한 환경에서 Edge Function으로 서비스 접수를 조회할 수 있다. `supabase/functions/support-intake/`는 별도 라이브러리 설치 없이 REST API를 호출한다. 함수는 전용 256비트 bearer 토큰의 SHA-256 다이제스트를 검증하고, 서버에 기본 제공되는 DB 키로 두 접수 테이블의 메타데이터만 읽는다. 배포 시 `index.ts`의 빈 `TOKEN_DIGEST`를 전용 토큰의 SHA-256 값으로 대체한다. 기본 소스는 빈 값으로 인증을 거부한다. 게이트웨이 JWT 검증은 끄고 함수 자체 인증을 사용한다.

원문 토큰은 Apps Script의 `SUPPORT_INTAKE_SECRET` 속성에 저장한다. 코드·원장·로그에 토큰을 기록하지 않는다. 토큰 교체 시 새 다이제스트로 함수 재배포 후 스크립트 속성을 바꾼다. Supabase 프로젝트용 service role 키를 스크립트에 저장하지 않는다.

개발 검증 시 `APP_BASE_URL`은 staging 웹, `SUPPORT_SERVICE_FEED_URL`은 개발 Supabase로 설정한다. 앱 제보 시작 시각과 사업자 커서를 검증 시작 시각으로 맞춘다. 운영 폼·Gmail과 같은 원장을 사용하더라도 `SUPPORT_SERVICE_LABEL=개발`로 Slack에서 환경을 구분한다. 개발 DB에 접수 행을 넣어 검증한 결과는 앱 UI의 입력·인증 검증과 구별해 기록한다.

Edge Function 회귀 검증은 `node --test ops/support-intake/edge-handler.test.mjs`로 실행한다. 무료 조직에서 함수 호출은 월 무료 할당량을 사용하며, 유료 요금제로 전환하기 전에는 해당 연결의 과금 조건을 다시 확인한다.
