# 원문 분석 OpenAI 전환

## Request
기존 번역에 사용하는 OpenAI 키/요청 방식을 커뮤니티 원문 분석에도 사용한다.

## Scope
- Anthropic 조사 어댑터를 OpenAI Responses API와 strict JSON Schema 출력으로 전환.
- CLI는 `OPENAI_API_KEY`를 사용하고 모델은 명시 인자 → 조사 모델 환경값 → 번역 모델 환경값 순서로 선택.
- 기존 근거 대조·별도 검증·시간/출력 제한·실패 시 제외를 유지한다.
- 테스트와 운영 안내 수정.

## Out of Scope
- `.env`, 키/비밀값, 배포, 스케줄러, DB/계정/실제 게시 변경.
- 별도 가챠 스캔 기능의 Anthropic 연동이나 collector 번역 코드 변경.
- 새 SDK 설치, 모델 자동 fallback, 조사/게시 정책 변경.

## Relevant Files
- `apps/web/src/lib/community-automation/research-model.ts`
- `apps/web/src/lib/community-automation/__tests__/research-model.test.ts`
- `apps/web/scripts/community-automation.ts`
- `docs/community-automation.md`
- 참고: collector의 `scripts/generate-gacha-product-ko-name-candidates.ts` (읽기 전용).

## Plan
1. 기존 번역의 Responses API JSON Schema 형식과 OpenAI 공식 문서를 확인한다.
2. 기존 fetch를 이용해 고정 OpenAI endpoint에 요청하고 완료된 assistant JSON만 받는다.
3. API 키/모델 선택을 전환하고 명시적인 설정 오류를 유지한다.
4. 거절/잘림/잘못된 JSON/API 오류/타임아웃/프롬프트 분리 테스트를 수행한다.
5. 타입·린트·전체 테스트 및 CLI help/오프라인 동작을 확인한다.

## Verification
- strict schema, store=false, 도구 실행 없음, 재시도 없음, 30초 제한.
- 완료 응답과 reasoning 항목 처리, refusal/미완료/중복 message/invalid JSON 거절.
- 키나 공급자 오류 본문을 로그에 노출하지 않음.
- 모델 우선순위 및 OpenAI 키 필요 조건 검증.
- 기존 2단계 조사 검증 및 비대상 변경 보존.

## Risks / Questions
- 번역 키가 collector 환경에만 있다면 실행 환경 로드는 별도로 필요하다. 값은 출력하지 않는다.
- Responses/Structured Outputs를 지원하는 모델을 명시해야 한다. 새 모델 ID를 임의로 고정하지 않는다.
- 실제 모델/API 호출은 키 연결 여부에 따라 검증 가능 범위가 달라진다.

## Adversarial Review
- 단순 API URL 변경만 하면 Anthropic 도구 응답 파서가 남는다 → 요청과 응답 파서/거절 처리를 모두 전환한다.
- OpenAI HTTP 응답에는 SDK의 output_text 편의 속성이 없을 수 있다 → output message content를 직접 검증한다.
- 실패/거절을 검증 성공으로 오인할 수 있다 → completed 상태의 단일 assistant JSON만 허용한다.
- 불필요한 의존성·자격증명 이전 위험 → native fetch, 기존 환경변수 이름, 비밀 파일 무수정으로 제한한다.

## Final Plan
원문 분석 전용 어댑터만 전환한다. 기존 번역과 같은 Responses API 계약을 쓰고 환경/키/기존 스캔·번역 기능은 수정하지 않는다. AI SDK 스킬의 새 SDK 도입 권장보다 사용자의 기존 구조 유지 지시를 우선한다.

## Implementation / Verification Result
- 분석 어댑터를 native fetch 기반 Responses API/strict JSON Schema로 전환했다. 30초 제한, 자동 재시도 없음, store=false, 미완료/거절/잘못된 JSON 제외를 유지했다.
- CLI와 모델 선택을 전환했고 운영 문서를 갱신했다. 기존 스캔의 Anthropic 연동과 collector 번역 코드는 수정하지 않았다.
- 전환 어댑터 테스트 14개 및 전체 웹 69개 파일/523개 테스트 통과. typecheck 통과, 전체 lint 오류 0/기존 비대상 경고 7개. CLI help도 확인했다.
- 기존 번역 환경의 키가 사용 가능함을 값 출력 없이 확인했다. 키 복사/환경 파일 변경 없이 같은 파일을 프로세스에 로드했다.
- 기존 번역 기본 모델 gpt-5.4-nano로 합성 문서 추출/검증 API 응답 형식을 확인했다. 문서는 근거 대조와 별도 검증에서 거절되었다. 첫 smoke의 긍정 채택 기대는 충족하지 못했으며, 연결/형식 검사와 콘텐츠 채택을 분리한 최종 smoke는 종료 코드 0이었다.
- 실제 매장 원문의 긍정 채택이나 게시/DB 쓰기는 검증하지 않았다. UI 변경이 없어 Penpot 동기화는 대상이 아니다.
- Prettier는 미설치여서 실행하지 않았으며 lint와 공백 검사를 수행했다. 비대상 사용자 변경은 보존했다.

## Follow-up: 실제 원문/비용 검증
- 원문 10개 및 동일 자료 진단/재검증을 수행했다. 누적 AI 8회, 입력 29,871/출력 1,293토큰, 약 $0.00759(1,500원/USD 가정 약 11.39원).
- 최초/재검증 모두 채택 0개. 빈 매장/주소 인용을 잘못된 공급자 응답으로 오인하는 처리를 수정하고, 광고 여부와 근거 부족을 별도 판단하도록 프롬프트와 스키마를 보강했다.
- 재검증의 남은 탈락 사유는 요약 근거/표현 불일치이며 긍정 채택 성공으로 보고하지 않는다. 자동 게시/가격 추출 검증은 아직 완료하지 않았다.
- 수정 후 전체 테스트 525개/typecheck 통과, lint 오류 0/기존 경고 7개. DB/계정/게시/환경값 쓰기는 없었다.
