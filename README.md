# Gacha Map

가챠 매장과 상품 정보를 한곳에서 찾는 웹·모바일 서비스입니다.

## 주요 기능

- **매장 탐색** — 지도와 현재 위치를 기반으로 주변 가챠 매장 찾기
- **상품 검색** — 상품명과 별칭으로 가챠 상품 탐색
- **리뷰와 제보** — 매장 리뷰와 상품·매장 정보 제보
- **운영 도구** — 웹 관리자·점주 페이지에서 매장과 상품 정보 관리

## 기술 스택

| 영역 | 기술 |
| --- | --- |
| 웹 | TypeScript · Next.js · React · styled-components |
| 모바일 | TypeScript · Expo · React Native · Expo Router |
| 상태 관리 | Redux Toolkit |
| 데이터·인증 | Supabase · PostgreSQL |
| 지도 | Naver Maps |
| 테스트·운영 | Vitest · GitHub Actions · Sentry |

## 프로젝트 구성

```text
apps/web/          웹 관리자·점주 도구 및 API
apps/mobile/       Expo 모바일 앱
packages/shared/   공유 타입·API 로직·유틸리티
supabase/          데이터베이스 관련 코드와 마이그레이션
```

## 로컬 개발

pnpm을 사용합니다. 실행 전 각 앱에 필요한 환경 변수와 외부 서비스 설정을 별도로 준비해야 합니다.

```sh
pnpm install --frozen-lockfile

# 웹: http://localhost:3000
pnpm --filter @gacha-map/web dev

# 모바일: Expo 개발 서버
pnpm --filter @gacha-map/mobile start
```

모바일의 지도 등 네이티브 기능은 플랫폼 개발 환경과 개발 빌드가 필요합니다.

## 검증

```sh
# 웹
pnpm --filter @gacha-map/web typecheck
pnpm --filter @gacha-map/web lint
pnpm --filter @gacha-map/web test:run

# 모바일
pnpm --filter @gacha-map/mobile typecheck
pnpm --filter @gacha-map/mobile lint
```

## 개발 문서

- [프로젝트 작업 규칙](AGENTS.md)
- [개발 워크플로](docs/codex/workflows.md)
- [프런트엔드 규칙](docs/frontend-rules.md)
- [API 계약](docs/api-contracts.md)
- [다국어 규칙](docs/i18n-rules.md)

제품 명세는 Notion, UI 디자인은 Penpot에서 관리합니다.
