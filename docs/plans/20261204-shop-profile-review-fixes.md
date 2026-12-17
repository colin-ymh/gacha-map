# 매장 프로필 수집 검토 보완

## Request
Astra가 재현한 네 가지 문제를 수정하고 미조사 매장 전수 조사 전에 검증한다.

## Scope
주소의 숫자·하이픈·호수 경계 보존, TS/SQL Unicode 정규화 일치, 네이버 보류 시 인스타 종속 처리 중단, 미조사 우선 큐, 구조 미확인과 정상 빈 결과 구분. 고정 대상·진행 보고서를 사용하는 수동 전수 조사 경로를 준비한다. 격주/정기 프로필 작업의 동시 실행도 방지한다.

## Out of Scope
인스타/블로그 콘텐츠 수집 재개, UI 변경, 기존 저장 데이터 삭제, API 키/환경 파일 변경, 검증 기준 완화 및 접근 제한 우회.

## Relevant Files
`scripts/lib/shop-external-profiles.ts`, `scripts/lib/shop-profile-discovery.ts`, `scripts/sync-shop-external-profiles.ts`, 관련 테스트, `.github/workflows/shop-external-profiles.yml`, `.github/workflows/biweekly-collector.yml`, 앱 SQL 회귀 및 서버 함수 보완안.

## Plan
1. 정규화/보류/큐 기아/응답 구조 변경을 재현하는 회귀 테스트를 작성한다.
2. 주소를 문자·숫자·하이픈 토큰으로 비교한다. 이름도 Unicode NFKC 정규화를 SQL과 일치시킨다.
3. 네이버 저장 결과가 saved/unchanged일 때만 종속 인스타 수집을 진행한다. 기존 보류 계정의 공개 조건도 명확히 한다.
4. 최초 조사 대상을 재시도보다 우선한다. 정상 PlaceListResult/PlaceListBusinesses 구조와 items 참조를 확인한 경우만 무결과로 처리한다.
5. 고정 대상 스냅샷과 고유 시도/남은 건수, 재개 및 제한 응답 중단을 갖춘 전수 조사 실행을 준비한다.
6. 회귀 테스트, 실제 공개 자료 fixture, 타입, DB 보완안 검증을 마친다. 구체적인 migration/서버 함수 변경은 준비된 SQL을 설명하고 별도 확인 후 dev→prod 적용한다.

## Verification
1-2/12, 1 2/12, 호수 차이, 전각문자/일본어 이름의 TS·SQL 동등성; 네이버 needs_review/protected에서 인스타 미호출과 다음 매장 진행; 고우선 재시도84곳보다 미조사1곳 먼저 조사; ROOT_QUERY만/변경된 타입/끊긴 참조 거부와 정상 빈 결과 허용; 전수 고정 대상의 재개/실패/미시도 집계.

## Risks / Questions
새 주소 토큰 규칙은 일부 표기 차이를 보류할 수 있다. 오연결보다 보류를 우선하며 기존 연결은 일괄 수정하지 않는다. SQL 보완에는 정규화 보조 함수·기존 함수 변경이 필요해 적용 확인을 받은 뒤 migration을 생성·검증한다. 전수 조사는 성공적 연결을 보장하는 것이 아니라 모든 고정 대상의 조사 결과를 기록하는 작업이다.

## Adversarial Review
- 문장부호를 삭제하면 다른 번호가 합쳐진다: 숫자 토큰 및 하이픈을 보존한다.
- 검색 파싱 실패를 매장 부재로 저장하면 정상 링크가 보류된다: 인식한 응답 구조에서만 부재 판단한다.
- 재시도 우선 정렬은 신규 대상을 굶길 수 있다: 최초 조사를 첫 우선순위로 두고 전수 작업은 고정 명단으로 재시도와 분리한다.
- 네이버 보류는 저장 실패가 아니다: 해당 매장 종속 단계만 보류하고 배치를 계속한다.
- 테스트 통과와 운영 반영·전체 조사 완료를 구분한다. 기존 데이터는 유지하고 숫자를 정확히 보고한다.

## Final Plan
네 가지 회귀를 먼저 차단하고 전수 조사 실행을 준비한다. 코드 검증 완료 후 구체적인 SQL 변경의 확인을 받은 뒤 dev/prod 적용·배포·전수 조사를 이어간다.

## Final verification and approval
- 사용자 승인: 정규화 보조 함수 1개·기존 서버 함수 4개 보완을 dev 검증 후 prod에 적용하고 전수 조사를 진행하도록 승인받았다.
- 적용 migration: 20261204064254_shop_profile_review_guards, 20261204064447_shop_profile_retry_replay_guard. dev→prod 순으로 적용했고 전체 rollback SQL 회귀가 두 환경에서 통과했다. 권한은 service_role 전용이며 변경 대상의 advisor는 기존 비공개 테이블 RLS/no-policy INFO만 있다.
- 동일 과거 응답 재전송도 최신 no_section 재시도 기한을 덮지 못한다. 기존 4인자 재시도 호출의 기본값 호환과 새 5인자 권한, stale 성공/실패, 부모 보류 시 종속 Instagram 비공개, 수동 독립 연결 보존을 회귀로 확인했다.
- Collector 42개 파일/432개 테스트, strict TypeScript 통과. Web 65개 파일/431개 테스트 통과. YAML 파싱과 실제 공개 검색 캐시 두 건(각4개 Place)에 대한 새 파서 검증 통과. TS/SQL 정규화14개 표본의 차이0.
- Astra 최종 재검토 Pass. 지적한 부분 DB 저장 후 배치 재개, Actions 간 고정 명단 artifact 복원, 저장 실패 미완료 처리, 호출 서명 회귀를 반영했다.
- 운영 매장 원본 baseline: 1774행/fingerprint b78ecb7b20968e16145e2200b6b16026. 전수 조사 시작 전 미조사1440개는 기존 프로필 행이 없는 대상이다. 조사 완료와 연결 성공을 구분해 집계한다.
- 커밋/PR/운영 코드 배포와 실제 전수 실행은 다음 단계다. 초기3시간 실행 한도에 닿으면 동일 checkpoint를 resume_run_id로 복원해 이어간다. 제한/인증/구조/저장 오류 시 즉시 중단하고 원인을 확인한다.

## Operational handoff
- App PR #80 merged at 94276526723e2068120b962b2f5f81485ede75bd; required Typecheck/Lint/Test passed. Vercel production dpl_FooBPXyFFrs8M97U1G5rZSu6UwuH READY.
- Collector PR #22 merged at 56d0f527ad1d4a1c3aa00e9ab0b57442cb9a29c2.
- Approved fixed-cohort full save run: 47284051439 (profiles job 144876334166). Inputs save=true, backfill_unvisited=true. Initial unvisited1440; baseline verified Naver160/Instagram71. This run remains active and is NOT yet a completed survey.
- Initial progress: 58 new survey records (1382 unvisited), verified Naver167/Instagram71. Existing verified Naver164 checked mid-run: name/address mismatch0 under new SQL rules. Original shops baseline1774/fingerprint b78ecb7b20968e16145e2200b6b16026.
- Resume with save=true/backfill_unvisited=true/resume_run_id=the last backfill run if runtime limit or interruption occurs. Download and inspect its artifact checkpoint/batch files; never create a new cohort to replace a partial one. Unknown shape/auth/block/quota/storage errors require investigation before retry.
- Astra final re-review Pass. The last identical replay/retry edge was subsequently fixed and rollback SQL verified dev/prod. Historical SQL tests accept needs_review OR stale for replayed changed identity, and still assert no public profile plus retained original ID/pending proof.

- Mid-run checkpoint observation: 510/1440 new survey records, 930 still unvisited; total verified Naver230/Instagram72. Run47284051439 remains active; not complete. New shop 소품플러스 (35a6ea54-a46b-4002-8198-86e9b2a8cc79) external-profiles API returned both Naver33431261 and Instagram sopumplus after deployed fixes.

- Halfway observation: 728/1440 new survey records, 712 unvisited; total verified Naver257/Instagram72. Same full save run47284051439 remains active and has not finished. Continue monitoring rather than claiming completion.

## Final completion verified 2026-12-07
- Run47284051439 finished SUCCESS on2026-12-04 08:32:04UTC (17:32KST). Artifact15822706792 verified: fixed1440, uniqueattempted1440, completed1440, missing0, duplicates0, 42batches,1644HTTP calls. New verified Naver204/Instagram3. Outcomes verified204/no_unambiguous_place745/no_section491; only no_section diagnostic errors, no fatal failures.
- Current active1745 (two additional registered shops since baseline), unvisited0, Naver373/Instagram74. All373 current verified collector Naver links agree with registered shop names/address under the new SQL rules (mismatch0). This is evidence-consistency validation, not an independent guarantee of real-world ownership.
- Newly linked 토이마켓 API (ff8aefc2-2136-4535-a958-28611fcfee68) returns Naver2031203762 and Instagram toymarket01. Profile workflow remains active; old Instagram/blog content workflows remain removed. Latest scheduled shop collection/promote stages passed.
- Separate product-master pipeline47714159067 failed: OpenAI429 no credits remaining during official-name review; health gate also failed. No billing/secret/production settings changed. This is independent of completed shop profile work and needs a separate follow-up after credits are restored.
- Verification summary: /private/tmp/shop-profile-backfill-verification-20261207.json. No further backfill resume is required for the original1440 cohort. Native UI remains pending its Notion/Penpot gate.
