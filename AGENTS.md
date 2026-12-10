# Gacha Map 프로젝트 작업 지침

## 작업 시작

요청이 바꾸는 사용자 동작과 완료를 확인할 방법을 먼저 정한다. 변경 대상과 가장 가까운 코드·테스트·문서부터 확인하고, 공유 계약이나 호출부에 영향이 있을 때 탐색 범위를 넓힌다.

## Language
- Respond in Korean by default.
- Use another language only when explicitly requested.

## Project
- This project is a service for discovering gacha shops and related shop information.
- Prioritize real user flows such as map, shop detail, search, and report.

## Core Rules
- Use TypeScript.
- Use Next.js unless the existing codebase clearly requires otherwise.
- Use Atomic Design and MVVM.
- Use Redux for global state.
- Use styled-components for styling.
- Follow the existing Supabase/Postgres structure for data-related work.

## Styling / Color Rule
- Never hardcode colors in components. Import web colors from `apps/web/src/styles/color.ts` and mobile colors from `apps/mobile/constants/colors.ts`.
- Add new colors to the relevant constants file first. Move hardcoded colors encountered in the changed code into those constants.
- Follow the existing platform implementation: Next.js/styled-components on web and Expo/React Native on mobile. Do not impose web component libraries on native screens.

## Project-Specific Conventions
- The Next.js middleware file is `src/proxy.ts`, and the exported function name must be `proxy`.
- Do not rename it to `middleware.ts` or export `middleware`, even if a generic Next.js warning suggests that convention.

## Safety
- Do not silently modify `.env`, secrets, deployment settings, production settings, or database schema.
- Explain and ask for confirmation before changing `.env`, secrets, deployment settings, production database-related settings, migrations, or schema.
- Warn before destructive changes such as file deletion, large replacements, or data deletion.
- Do not commit automatically. Report first.

## Docs Rule
- Read relevant docs in `docs/` before making structural decisions.
- Align implementation with documented rules when docs exist.
- Use `docs/agent-rules.md` for a short overview of project agent responsibilities.

## Spec Rule
- Product specs must be checked in Notion. `docs/screens.md` is only a supporting reference, not the source of truth.
- UI work requires the Notion spec first.
- Frontend implementation requires the Penpot UI first.
- Workflow order: Notion spec check -> Penpot UI design check -> frontend implementation.
- If the spec is not available in Notion, pause the UI task and report it to the user.

## Penpot Sync Rule
- After changing UI layout, component placement, or adding screens, the main session must synchronize the Penpot design with the reviewed implementation.
- Copy-only and color-token-only changes may skip synchronization.
- Include synchronization status in the change report; report missing MCP access as an unresolved item.

## Supabase Migration Rule
- Keep migration files in `supabase/migrations/` for inclusion in the eventual commit; do not commit automatically.
- After the required user confirmation, apply migrations through Supabase MCP in the main session: dev first, verify, then prod.
- A migration-dependent change is not ready to merge into `main` until the required production migration is applied and verified. Missing approval or access blocks that step.

## Release Rule
- Before mobile versioning, builds, credentials work, or store submission, read `docs/codex/release.md` and `docs/RELEASE_PROCESS.md`.
- These are procedures, not standing authorization to modify deployment settings, credentials, or production resources.

## Plan-Review-Implement-Verify Workflow
- For medium or larger features, multi-file implementation, architecture, UI flow, or DB/API contract changes, save the plan in `docs/plans/YYYYMMDD-<short-task-name>.md`.
- Include Request, Scope, Out of Scope, Relevant Files, Plan, Verification, Risks / Questions, Adversarial Review, and Final Plan.
- Review omissions, scope, rule conflicts, implementation feasibility, and verification gaps before implementation; update the final plan first.
- The main Codex session owns planning, review, implementation coordination, and final verification. Do not require Claude models or a Claude-only review command.
- Treat `codex:adversarial-review` (including the `adverserial` typo) as a request for critical review, not a guaranteed installed command.
- Small, clear fixes may proceed directly. Delegation follows the existing bounded-task rules; no fixed model override is required.
- Verify the final diff against the plan, tests/build results, i18n, state, styling, architecture, and DB/API contracts.
- A delegated review with no new output or progress for five minutes may be cancelled; do not interrupt a demonstrably progressing build/test. Report partial results and the reason for cancellation.

## Codex Workflows and Hook Equivalents
- Read `docs/codex/workflows.md` for requests to plan a feature, write tests, prepare a commit, ship a PR, or reset development caches.
- Apply its verification, formatting, API-contract, sensitive-file, and bounded-output checks during normal work too. Claude hook files are not automatically activated by these instructions.
- Preserve unrelated user changes. Run checks for the changed workspace; root scripts only cover web.

## MCP Rule
- MCP-dependent work must be handled in the main Codex session.
- Do not assume subagents can use MCP tools.
- The intended project MCP inventory source is `.mcp.json`, when present. Verify actual tool availability separately; a documentation entry does not establish a connection. See `docs/codex/setup.md` for the current audit and `.codex/mcp.md` for the legacy inventory.
- Do not duplicate MCP tokens or secrets into additional files.
- Notion, Penpot, Supabase, Slack, and Android Debug Bridge MCP work must be coordinated by the main session.
- When Slack delivery is authorized for the task, the main session posts the summaries using the channels in `docs/workflow.md`.

## Delegation

- Before delegating, read [the handoff and reporting rules](docs/workflow.md) and the relevant role. The main session owns dependencies, MCP work, and final verification.

## Mobile/PC Component Reuse Rule
- New web work defaults to admin/shop-manager tools; confirm ambiguous scope against the Notion spec. Do not invest in parity for consumer web screens scheduled for removal.
- The following component reuse rules apply within the remaining consumer web UI (mobile browser versus PC panel).
- Expo/React Native and Next.js do not share component files without a react-native-web bridge. Across native and web, preserve documented labels/styles/interactions; share types, API logic, and utilities through `packages/shared`.
- PC side panels on web must reuse mobile UI components.
- Do not create separate PC-only components for the same screen.
- One component should handle both contexts: full-screen on mobile and 360px panel on web.
- Apply responsive behavior through props or container width, not duplicated components.
- Button labels, styles, placeholder text, and interaction patterns must be identical between mobile and PC unless a difference is explicitly documented.
- PC-only additions must be isolated as appended elements outside the shared component.
- If mobile and PC designs conflict, flag the inconsistency before implementation. Default to mobile as the source of truth.

## Quality Gate
- A result can move forward only if:
  - it satisfies the core request,
  - it does not violate project rules,
  - the next step can start immediately from it,
  - no critical issue or major omission remains.

## Rework Policy
- If critical items are missing, request revision.
- If the same step fails twice, escalate to the user.

## Change Report
After code changes, report only:
- Changed files
- Reason for the changes
- Risks or items that still need confirmation
- Suggested commit message

## RTK
- Prefer `rtk` prefixes for high-output commands when available, especially tests, builds, git diff/status, and package tooling.
- If `rtk` is unavailable, use the normal command and summarize long output.
