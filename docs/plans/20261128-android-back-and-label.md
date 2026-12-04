# Android 16 뒤로가기 및 운영 표시명 수정

## Request
API 36 베타에서 확인한 시스템 뒤로가기 및 GachaMap Dev 표시명 문제를 수정한다.

## Scope
커밋된 Android manifest와 Expo 재생성 설정에 기존 뒤로가기 호환 설정을 적용하고 production 빌드 훅에서 앱 표시명을 변경한다.

## Out of Scope
SDK 업그레이드, 화면 레이아웃 변경, iOS, 운영 DB, 자동 커밋.

## Relevant Files
`apps/mobile/app.config.js`, `apps/mobile/android/app/src/main/AndroidManifest.xml`, `apps/mobile/scripts/set-android-bundle-id.js`.

## Plan
1. API 36에서 시스템 뒤로가기의 JS 전달 경로를 유지하도록 predictive back을 임시 opt out한다.
2. production 훅에서 strings.xml의 app_name을 GachaMap으로 변경한다. 로컬 개발 표시명은 유지한다.
3. 격리 복사본으로 훅의 production/preview/반복 실행, Expo manifest mod 결과, 모바일 타입·린트 및 가능한 네이티브 검증을 수행한다.

## Verification
훅 fixture에서 패키지/이름/다른 리소스 보존 확인. Expo manifest mod 및 정적 manifest 속성 확인. 모바일 typecheck/lint와 diff 검사. Android 빌드 성공 시 API 36 에뮬레이터에서 뒤로가기 회귀 확인.

## Risks / Questions
predictive back 애니메이션은 일시 비활성화된다. SDK 업그레이드 시 정식 지원 전환 필요. 기존 2.2.0(9)은 변경되지 않으며 배포 반영에는 새 네이티브 빌드가 필요하다.

## Adversarial Review
- manifest만 수정하면 prebuild에서 설정이 사라지므로 config plugin도 적용한다.
- 앱 이름을 소스 리소스에서 일괄 교체하면 개발용 구분이 사라지므로 production 훅에서만 교체한다.
- 훅 검증은 원본 네이티브 파일을 변경하지 않는 fixture에서 수행한다.
- 공식 Android 16 문서의 임시 opt out 방식이며 권한/보안 설정 변경은 없다.
- UI 배치 변경이 없어 Notion/Penpot 디자인 수정 대상은 없다.

## Final Plan
기존 구조 안에서 네이티브 호환 속성과 production 이름 패치만 추가한다. 최초 수정·로컬 검증 이후 사용자가 새 운영 빌드와 기존 비공개 베타 재제출을 승인했으므로 아래 릴리즈 단계를 이어간다.

## Verification Results — 2026-11-29
- `withAndroidBackNavigationFix`와 커밋된 manifest 모두 `android:enableOnBackInvokedCallback="false"` 적용.
- 임시 fixture에서 preview 무변경, production 패키지·표시명 변경, 다른 리소스 보존, 반복 실행 및 app_name 누락 시 실패 검증 통과. 원본 개발 표시명은 유지.
- 실제 Expo `compileModsAsync` introspection으로 manifest 속성 생성 확인. 네이티브 파일 재생성은 수행하지 않았다.
- 모바일 typecheck, lint 오류 0/기존 경고 73, Node 문법 및 diff 공백 검사 통과. 설치된 Prettier 실행 파일이 없어 자동 포맷 검사는 미수행.
- Gradle offline manifest 병합은 캐시 없는 AAR 의존성으로 실패하여 온라인 재검증을 시작했다. 결과는 아래에 별도 기록한다.
- 온라인 `:app:processDebugMainManifest`는 외부 의존성 다운로드의 SSL 소켓 응답 대기로 수 분간 진척이 없어 중단했다(exit 130). 네이티브 병합·APK 빌드 성공으로 간주하지 않는다. 기존 intermediates의 API 35 산출물은 이번 검증 근거에서 제외했다.
- 수정 빌드의 에뮬레이터 뒤로가기 회귀 및 표시명 설치 검증은 아직 미수행이다. 기존 2.2.0(9)의 심사 상태나 산출물은 변경하지 않았다.
- 설정만 변경했으므로 Penpot 동기화 대상은 없다.

## Native / Emulator Verification — 2026-11-29
- 온라인 `:app:assembleDebug` 성공(16m 34s, 679 tasks). 의존성 다운로드 후 기존 네이티브 검증 차단이 해소됐다. 새 merged manifest에서 target SDK `36`, `android:enableOnBackInvokedCallback="false"` 확인.
- production 훅을 별도 fixture에서 실행해 생성한 `strings.xml`을 임시 Gradle init script의 debug resource overlay로 사용했다. 이 검증 APK 빌드도 성공(6s)했고 `aapt dump badging`에서 label `GachaMap`, target SDK `36` 확인. 원본 개발용 strings.xml의 `GachaMap Dev`는 보존했다.
- Android 16/API 36 ARM64 `Gacha_API36_QA`에 로컬 debug APK(`com.gachamap.app.dev`, versionCode 2)를 설치했다. 기존 스토어 AAB와 구분되는 로컬 검증 산출물이며 EAS production 빌드 완료를 의미하지 않는다.
- Metro에서 환경 파일 로드 없이 운영 API URL을 지정해 실행했다. 지도·둘러보기·상품 목록·교보문고 광화문점 상세가 로딩됐다. 위치 권한 안내의 표시명도 `GachaMap`으로 확인했다.
- 둘러보기 → 산리오 상품 목록 → 시스템 `KEYCODE_BACK`: 앱 종료 없이 둘러보기 복귀 확인. 이전 API 36 AAB의 런처 이동 문제와 달리 MainActivity가 계속 foreground에 남았다.
- 지도 마커 → 샵 카드 → 샵 상세 → 화면 왼쪽 가장자리 swipe: 앱 종료 없이 지도/샵 카드로 복귀 확인. Android crash buffer는 비어 있었다.
- 검증 범위는 로컬 개발 APK의 native 설정과 실제 production 훅 생성 리소스다. EAS production release 모드/스토어 설치·업데이트 및 실기기 검증은 남아 있다. 기존 제출 2.2.0(9)은 수정되지 않았다.

## Authorized Release Plan — 2026-11-29
- 요청: 검증된 수정을 새 EAS production 빌드에 포함하고 기존 비공개 베타에 재제출한다.
- 현재 모바일·공유 소스는 로컬 `main`과 동일하며 차이는 이번 Android 설정·훅 5개 파일뿐이다. `main` 기준의 격리 복사본에 이 파일만 적용한다. 커밋되지 않은 웹/DB 및 수집 작업은 제외한다.
- 기존 버전 2.2.0을 유지하고 EAS 원격 versionCode 자동 증가를 사용한다. 비밀 파일·EAS 환경·자격증명 설정은 변경하지 않는다.
- AAB 빌드 성공 후 패키지/표시명/versionCode/API 36/뒤로가기 속성을 확인하고 같은 AAB에서 만든 APK를 API 36 에뮬레이터에 설치하여 뒤로가기를 검증한다.
- Console에서 기존 `안드로이드 베타테스트 1기` 트랙과 심사 상태를 확인한다. 새 빌드만 포함해 검토 제출하고 최종 접수 상태를 확인한다. 기존 심사 취소가 별도로 필요하면 영향을 확인한 뒤 최소 범위로 처리한다.
- 검증 실패 시 제출하지 않으며 운영 웹·DB·정식 출시에는 손대지 않는다.

## Production Build / Beta Submission — 2026-11-29
- 격리 소스: `main` `15b72666f011e7279cb641671e06a2406237601b`와 Android 수정 5개 파일. 복사본 `/private/tmp/gacha-android-back-label-release-20261129`. 원본 개발용 패키지·표시명은 보존했다.
- EAS production 빌드: `1266562d-567c-4c8e-a151-9404e6e713c8`, 버전 `2.2.0`, 원격 versionCode `10` 배정. 기존 원격 keystore와 production 환경을 사용했으며 자격증명·환경 설정은 변경하지 않았다.
- 기존 게시 개요 탭은 오래된 심사 상태를 표시했다. 트랙을 새로 조회한 결과 `9 (2.2.0)`은 11월 28일 20:35 게시되어 선택한 테스터에게 제공 중이었다. 기존 심사 취소 없이 같은 비공개 트랙에 새 초안(release 5)을 생성했다.

## Production Artifact Verification — 2026-11-30
- EAS `1266562d-567c-4c8e-a151-9404e6e713c8` 성공. 완료 시각 `2026-11-29T02:13:14.147Z`. 운영 AAB `/private/tmp/gacha-map-2.2.0-10.aab`, SHA256 `433ffcbf79071eaa9e0c0f77249ac8691c0991ba684de2fc51e2218a151323b9`. ZIP 전체 CRC 검사 통과.
- 실제 AAB 매니페스트에서 `com.gachamap.app`, `2.2.0`, versionCode `10`, target SDK `36`, `enableOnBackInvokedCallback=false` 확인.
- 같은 AAB에서 bundletool로 생성한 universal APK의 label `GachaMap` 확인. API 36 에뮬레이터에서 기존 AAB 기반 9번 앱을 10번으로 업데이트 설치했다. 이 APK는 검증용 로컬 debug 재서명이며 Play App Signing 업데이트 검증과 구분한다.
- 운영 번들의 둘러보기 → 산리오 상품 목록 → 시스템 KEYCODE_BACK에서 둘러보기 복귀, 지도 → 교보문고 광화문점 상세 → 가장자리 swipe에서 지도/샵 카드 복귀를 확인했다. 앱 MainActivity 유지 및 crash buffer 비어 있음 확인.
- Console release 5에 원본 EAS 서명 AAB `10 (2.2.0)` 업로드·처리 완료. 기존 9번은 새 릴리스에 포함하지 않는다. 실기기 및 Play Store 경유 설치·업데이트는 아직 미검증이다.
- Console 검토 화면에서 지원 기기 감소 0건, 차단 오류 없음 확인. 경고는 기존과 동일한 가독화 파일 미첨부 1건이다. 비공개 베타 대상 출시율 100%로 저장했다.
- 2026-11-30 Google 검토 전송을 확정했다. 게시 개요의 **검토 중인 변경사항**에서 `비공개 테스트 - 안드로이드 베타테스트 1기` / `10 (2.2.0)` / `전체 출시 시작` 확인. 제출 대상은 이 릴리스 1건이며, 자동 빠른 검사 진행 중(확인 시 5%, 최대 14분 안내)으로 표시됐다. 검사가 성공하면 심사에 전송되는 상태이고, 아직 심사 승인·테스터 제공 완료로 간주하지 않는다.
- 관리형 게시가 비활성화되어 승인 후 기존 비공개 베타 대상에 반영된다. 정식 출시, 운영 웹·DB·자격증명 변경 및 커밋은 수행하지 않았다.

## Authorized Commit / Push — 2026-12-04
- 사용자 요청으로 완료된 Android 변경만 별도 브랜치에서 커밋·푸시한다. 기존 develop 작업 트리의 웹·DB·수집 변경은 포함하지 않는다.
- 변경 범위: API 36 / AGP 8.9.2, 시스템 뒤로가기 호환 설정, production 표시명 훅 및 관련 계획·검증 기록 2개.
- 커밋 직전 모바일 typecheck 통과. lint 오류 0 / 기존 경고 73. diff 공백 검사 통과. 설치된 Prettier 실행 파일은 없어 자동 포맷 검사 미수행.
- 네이티브/AAB 및 에뮬레이터 검증 결과는 위 기록을 재사용한다. 이번 단계에서는 새 빌드·스토어 제출·운영 설정 변경을 수행하지 않는다.
- 실기기와 Play Store 경유 설치·업데이트 검증은 남아 있다. Penpot 동기화는 설정 변경만 있어 대상이 아니다.
