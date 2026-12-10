# AI 작업 지침 정리

## Request

AI가 저장소의 Markdown 지침을 더 효율적으로 사용하게 한다.

## Scope

세션 시작 지침, 위임 절차, Claude 명령 다섯 개와 그 명령이 참조할 작업 절차를 정리한다.

## Out of Scope

제품 사양, 과거 계획, 코드, 에이전트 설정 및 운영 리소스.

## Relevant Files

루트의 AGENTS.md와 CLAUDE.md, docs/workflow.md, docs/codex/workflows.md, .claude/commands/의 명령 문서.

## Plan

시작 문서를 공유하고 긴 위임 절차는 해당 작업에서 읽도록 옮긴다. 명령별 절차는 기존 워크플로 문서로 연결한다.

## Verification

명령 이름과 문서 제목, import 경로, 워크스페이스 스크립트, diff의 공백 오류를 확인한다. 기존 릴리스 체크리스트가 보존되는지 비교한다.

## Risks / Questions

시작 문서를 줄이는 과정에서 승인 조건이나 프로젝트 고유 규칙이 누락될 수 있다.

## Adversarial Review

릴리스 절차 사본, 상충하는 Slack 채널, 실제로 없는 기획 문서, 모바일 작업을 검증하지 못하는 루트 명령을 확인했다.

## Final Plan

안전·UI·마이그레이션 조건은 공통 지침에 유지한다. 릴리스 상세 지침은 기존 문서에 유지하고 위임과 명령 실행에 필요한 세부 내용만 작업별 문서에서 읽도록 한다.
