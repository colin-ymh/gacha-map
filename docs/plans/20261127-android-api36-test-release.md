# Android API 36 / 2.2.0 검증 배포

## Request
Android 타겟 API를 36으로 올리고 2.2.0을 검증 배포한다.

## Scope
- 기존 Expo 53 / React Native 0.79 기반에서 Android compile/target API 36 및 호환 AGP 적용.
- 모바일 타입·린트·Android 번들 검증, EAS production AAB 빌드 및 테스트 트랙 제출.

## Out of Scope
정식 출시, iOS 변경, SDK 전체 업그레이드, DB·운영 서버 변경, 자동 커밋.

## Relevant Files
`apps/mobile/app.config.js`, `apps/mobile/android/gradle.properties`, `apps/mobile/android/build.gradle`, `apps/mobile/eas.json`, `docs/pending-prod.md`.

## Plan
1. API 36 요구사항과 기존 네이티브 설정, 배포 차단 요소 확인.
2. config plugin과 커밋된 Android 프로젝트 설정을 함께 변경.
3. 모바일 타입·린트 및 번들/빌드 검증.
4. 원격 production 자격증명으로 2.2.0 AAB 빌드, 결과 확인.
5. 검증 통과 및 운영 API 호환성이 확보된 경우 테스트 제출하고 Console 결과 확인.

## Verification
타입 검사, 린트, 최종 diff, AAB applicationId/versionName/versionCode/targetSdk 및 Play Console 테스트 트랙 상태 확인. 사용자의 후속 지시에 따라 Android 16 에뮬레이터에서 QA한다. 실기기 검증은 미수행으로 명시하고 에뮬레이터 검증과 구분한다.

## Risks / Questions
- Play Console: API 36 요건, 비공개 테스트 4/12명으로 정식 출시 불가.
- 2.2.0 운영 호환성 및 마이그레이션 미확인 항목이 pending-prod에 남아 있다. DB 변경 없이 기존 운영 API에 안전한지 점검해야 한다.
- production 제출 프로필은 internal 트랙이다. 기존 비공개 테스트 트랙은 식별자가 별도이며 정확한 제출 경로를 확인한다.
- Android 16 edge-to-edge 및 뒤로가기 변화는 기기 검증 대상.

## Adversarial Review
- app.config만 바꾸면 커밋된 android에 반영되지 않으므로 gradle.properties도 수정한다.
- 기존 AGP 8.8.2는 API 36 지원 기준에 미달하므로 8.9.2로 명시한다.
- 사전 존재하는 AAR metadata 검사 비활성화를 새 검증의 근거로 삼지 않는다.
- unrelated working tree를 보존하고 비밀 값은 출력하지 않는다.
- 필수 검사 실패나 운영 계약 미확인 상태에서는 테스트 배포라도 진행하지 않는다.

## Final Plan
SDK 전체 변경 없이 Android API와 AGP만 올린다. 필수 검증과 운영 API 의존성 검토를 먼저 끝내고, 안전한 AAB만 테스트 트랙에 배포한다. 실제 기기/스토어 검증 한계는 결과에 명시한다.

## Verification Results — 2026-11-28
- 이전 대화의 EAS production 빌드 `ecc0c807-f588-4256-a87e-1dcfbea22721` 완료를 확인했다. 기존 격리 복사본에서 생성한 산출물을 재사용했으며 현재 작업 트리의 다른 변경은 포함하지 않았다.
- AAB 매니페스트: `com.gachamap.app`, versionName `2.2.0`, versionCode `9`, compile/target API `36`, min API `24`.
- Google bundletool 1.18.3으로 같은 AAB를 universal APK로 변환해 Android 16/API 36 ARM64 에뮬레이터 `Gacha_API36_QA`에 설치했다. 검증용 APK는 로컬 debug 서명이며 Play에 올린 파일은 기존 EAS 서명 AAB다.
- 홈 운영 데이터, 위치 권한 거부 시 지도·마커, 마커 카드 및 교보문고 광화문점 상세, 검색 입력·목록, 둘러보기 분류 및 산리오 상품 285건 목록을 확인했다. 충돌 버퍼와 AndroidRuntime/ReactNativeJS 오류 로그는 비어 있었다.
- 모바일 typecheck 통과, lint 오류 0/기존 경고 73. 이번 작업 대상 diff 공백 검사 통과.
- Play Console에서 `9 (2.2.0)` / target SDK `36` 업로드 및 비공개 트랙 `안드로이드 베타테스트 1기` 저장을 확인했다. 지원 기기 감소는 0건. 제출 대상은 이 베타 릴리스 1건이다.
- Console 경고는 가독화 파일 미첨부 1건이다. 이 빌드의 기본 Proguard 설정은 비활성화이며 배포 차단 오류는 없었다.
- 해당 베타 변경사항 1건을 Google에 전송하고 자동 검사 이후 게시 개요의 **검토 중인 변경사항**에 `비공개 테스트 - 안드로이드 베타테스트 1기` / `9 (2.2.0)` / `전체 출시 시작`이 표시됨을 확인했다. 관리형 게시가 비활성화되어 승인 후 베타 트랙에 반영된다. 아직 테스터 제공 완료 상태는 아니다.

## Remaining QA / Limits
- 실기기, 로그인·제보·사업자 등록·알림 및 Play 설치 후 업그레이드는 검증하지 않았다.
- 샵 상세에서 시스템 `KEYCODE_BACK` 후 런처로 나가는 동작이 관찰됐다. 충돌 로그는 없고 재실행 및 검색 화면의 앱 내 뒤로가기는 정상이었다. 실제 제스처 뒤로가기와 기존 버전 대비 회귀 여부는 별도 확인이 필요하다.
- 설치 앱 표시명은 기존 네이티브 리소스의 `GachaMap Dev`로 나타났다. 패키지는 운영용 `com.gachamap.app`이 맞으며, 정식 출시 전 표시명 정리가 필요하다.
- 설정만 변경했으므로 Notion/Penpot UI 수정·동기화 대상은 없다. 운영 DB/웹 설정 및 자동 커밋은 수행하지 않았다.
