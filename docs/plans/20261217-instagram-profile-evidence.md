# 인스타그램 매장 계정 검수

## Request
가챠츠키의 확인되지 않은 계정을 숨기고 유사 오연결을 예방한다.

## Scope
Collector의 매장 프로필 수집과 보고, 운영의 가챠츠키 단건 정정, 기존 자동 연결의 근거 분포 확인.

## Out of Scope
기존 링크 일괄 변경, 콘텐츠 수집 재개, 신규 자격증명, DB 스키마와 UI 변경.

## Relevant Files
Collector의 `scripts/lib/shop-external-profiles.ts`, `scripts/sync-shop-external-profiles.ts`, 관련 회귀 테스트 및 프로필 수집 문서. 기존 비공개 `shop_external_profiles.pending_profile`을 사용한다.

## Plan
1. 가챠츠키 Instagram을 수동 검수 보류로 전환하고 운영 조회를 검증한다.
2. 네이버에서 매장이 일치하더라도 Instagram 링크는 검수 후보로 만들고 비공개로 저장한다.
3. 실행 결과에서 후보와 검증된 네이버 링크를 별도로 집계한다.

## Verification
가챠츠키 운영 조회에서 네이버만 반환, 신규 후보 비공개와 검수 근거 유지, 기존 수동 결정과 최신 관측 보존, 재실행 시 후보 중복 방지, 수집 회귀·타입 검사.

## Risks / Questions
기존 자동 승인 링크는 일괄 변경하지 않는다. 새 Collector가 정상 재조사한 링크에는 검수 보류가 적용된다. Meta 접근성이나 네이버 정보만으로 매장 공식 계정 여부를 판단하지 않는다.

## Adversarial Review
건너뛰기나 동시 실행이 과거 후보로 검수 결정을 덮을 수 있다. DB 행 상태와 저장 시각을 조건으로 검사하고 신규 삽입 시 충돌을 무시한다. 네이버와 Instagram 개수를 독립 집계하고 접근 오류를 삭제나 부재로 처리하지 않는다.

## Final Plan
기존 비공개 후보 칼럼과 저장 제약을 사용해 Instagram 후보를 수집 단계에서 격리한다. Naver의 기존 서버 함수와 수동 검수 보호를 유지한다. 롤아웃 전 회귀와 개발 DB의 공개 조회를 확인한다.

## 운영 건별 검수 기록

자동 승인된 Instagram 연결 73건(계정 54개)의 계정 소개·운영 채널·지점 주소를 대조했다. 아래 인스타그램 링크는 수집된 계정 소개를 대조한 기록이다. 웹에서 프로필을 직접 열 수 없는 경우 해당 사실을 계정 삭제나 부재로 해석하지 않았다. 캑티는 브랜드 공용 계정이며 지점별 주소 근거를 따로 남겼다. 공개를 유지한 건은 수동 검수로 보호하고, 보류 건은 비공개 후보로 보존하고 7일 뒤 다시 조사하도록 등록했다.

| 매장 | 계정 | 판정 | 근거 |
| --- | --- | --- | --- |
| 애니랩스 | @ani_labs_official | 공개 유지 | 운영 링크 페이지가 해당 계정을 직접 연결 · [출처](https://litt.ly/anilabs) |
| 애니세카이 대구점 | @anisekai79_dg | 공개 유지 | 계정 소개에 대구점 도로명·층 일치 · [출처](https://www.instagram.com/anisekai79_dg/) |
| 가챠샵 안산점 | @ansan_gachashop | 보류 | 일치하는 공식 계정 근거 미확인 |
| 아츠메굿즈 | @atsumegoods | 공개 유지 | 계정 소개에 매장 상호·창원 가로수길 명시 · [출처](https://www.instagram.com/atsumegoods/) |
| 뽀글가챠 | @bbo_gacha | 공개 유지 | 계정 소개에 도로명·층 일치 · [출처](https://www.instagram.com/bbo_gacha/) |
| 봉봉가챠 오산시청점 | @bongbong.gacha_osan | 공개 유지 | 계정 소개에 오산시청점·성호대로 130 명시 · [출처](https://www.instagram.com/bongbong.gacha_osan/) |
| 브라더굿즈 가챠 대전은행점 | @brother.goods.daejeon | 공개 유지 | 계정 소개에 대전 은행동 지점·지하 1층 명시 · [출처](https://www.instagram.com/brother.goods.daejeon/) |
| 브라더굿즈 신도림 | @brother.goods.sindorim | 공개 유지 | 계정 소개에 신도림 테크노마트 B1 41호 명시 · [출처](https://www.instagram.com/brother.goods.sindorim/) |
| 캑티 가챠샵 고잔점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://open.114.ai.kr/s/pmutcjkkxbwt) |
| 캑티 가챠샵 미사점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티 가챠샵 방이점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://www.aipri.co.kr/kr/about/location_pop.php?idx=409) |
| 캑티 가챠샵 서현점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티 가챠샵 선부점 | @cacti.gachashop | 보류 | 매장 호수 상충: 운영 등록 107호, 인허가 자료 105·106호 · [출처](https://db114.kr/place/culture/view/C51_3930000_CDFF2241142026000003) |
| 캑티 가챠샵 수원역점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티 가챠샵 안산중앙점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티가챠샵 고대점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://db114.kr/place/culture/view/C51_3070000_CDFF2241142026000004) |
| 캑티가챠샵 구래점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://open.114.ai.kr/s/hhesn5awkscn) |
| 캑티가챠샵 구월2광장점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://db114.kr/place/culture/view/C51_3530000_CDFF2241142026000004) |
| 캑티가챠샵 금정점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://open.114.ai.kr/s/zmsepzywyjmx) |
| 캑티가챠샵 대학로점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://db114.kr/place/culture/view/C51_3000000_CDFF2241142026000005) |
| 캑티가챠샵 서현로데오점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://db114.kr/place/culture/view/C51_3780000_CDFF2241142026000014) |
| 캑티가챠샵 수유점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티가챠샵 신중동점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티가챠샵 연수점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://db114.kr/place/culture/view/C51_3520000_CDFF2241142026000005) |
| 캑티가챠샵 은계점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캑티가챠샵 혜화점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://clawspot.uk/near/daehangno) |
| 캑티가챠샵 홍대점 | @cacti.gachashop | 공개 유지 | 브랜드 공용 계정 소개와 별도 지점 목록·도로명 확인 · [출처](https://m.switchs.co.kr/page/map.html) |
| 캐칭덕 대구동성로2호점 | @catchingduck_official | 보류 | 동성로2호점의 주소는 인허가에서 확인되나 해당 계정의 지점 운영 근거 미확인 · [출처](https://db114.kr/place/culture/view/C51_3410000_CDFF2241142025000013) |
| 애니몽땅 청주성안점 | @cj.animation | 공개 유지 | 계정 소개에 청주 성안로 29 명시 · [출처](https://www.instagram.com/cj.animation/) |
| 콜리가 다니는 피규어 상점 | @colley0217 | 보류 | 해당 점포의 인스타그램 입고 자료는 있으나 원문 계정과 기존 계정 일치 미확인 · [출처](https://duckarchive.kr/places/32b13825-85b5-4aa8-92b9-c7f6c6a1aa2d) |
| 다비츠가챠 서울숲점 | @dabit._.s | 공개 유지 | 계정 소개에 서울숲6길 10과 서울숲점 명시 · [출처](https://link.inpock.co.kr/dabits) |
| 다비츠가챠샵 | @dabitsgacha | 공개 유지 | 운영 계정이 가챠샵 계정을 안내하고 자체 링크에 미사점 위치 명시 · [출처](https://link.inpock.co.kr/dabits) |
| 달달가챠샵 | @daldalgacha | 보류 | 포항 매장과 계정을 연결할 독립 근거 미확인 |
| 소품샵에쿠보야 | @ekuboya_ | 공개 유지 | 계정 소개에 대전 은행동 지점·층 일치 · [출처](https://www.instagram.com/ekuboya_/) |
| 피규어 마치 | @figmachi_store | 공개 유지 | 계정 소개에 천안 성정동 지번·303호 명시 · [출처](https://www.instagram.com/figmachi_store/) |
| 피규어플렉스 신촌점 | @figure_flex_sinchon | 공개 유지 | 계정 소개에 연세로 35 지하1층 명시 · [출처](https://www.instagram.com/figure_flex_sinchon/) |
| 피규어냥 | @figure_nyang | 공개 유지 | 계정 소개에 충주 국원대로 70 2층 명시 · [출처](https://www.instagram.com/figure_nyang/) |
| 피규어메이트 | @figuremate_v | 공개 유지 | 계정 소개에 송파구 올림픽로12길 36 명시 · [출처](https://www.instagram.com/figuremate_v/) |
| 가챠 얼라이브 02 | @gacha_alive0102 | 공개 유지 | 공용 계정 소개에 02 원마운트와 03 교하로 87 각각 명시 · [출처](https://www.instagram.com/gacha_alive0102/) |
| 가챠 얼라이브 03 | @gacha_alive0102 | 공개 유지 | 공용 계정 소개에 02 원마운트와 03 교하로 87 각각 명시 · [출처](https://www.instagram.com/gacha_alive0102/) |
| 가챠밍 | @gacha_ming | 공개 유지 | 계정 소개에 안양로314번길 10과 105호 명시 · [출처](https://www.instagram.com/gacha_ming/) |
| 가챠센 | @gacha_sen | 공개 유지 | 계정 소개에 김해 내외중앙로 41과 1층 명시 · [출처](https://www.instagram.com/gacha_sen/) |
| 가챠샾 | @gacha_yeosu | 공개 유지 | 계정 소개에 여수 통제영4길 7-1과 1층 명시 · [출처](https://www.instagram.com/gacha_yeosu/) |
| 가챠오션 용인보정점 | @gacha._.ocean_yongin | 공개 유지 | 계정 소개에 죽전로15번길 8-5 102호 명시 · [출처](https://www.instagram.com/gacha._.ocean_yongin/) |
| 가챠뱅크 노원은행사거리 | @gachabank_ | 공개 유지 | 계정 소개에 노원 은행사거리 지점 명시 · [출처](https://www.instagram.com/gachabank_/) |
| 가챠쿠지야 | @gachakujiya_yeosu | 보류 | 여수의 유사 매장 결과와 동일 계정·지점 근거 미확인 |
| 가챠몽땅 | @gachamongttang | 공개 유지 | 계정 소개에 능라동길 48 2층과 피규어몽땅 내부 명시 · [출처](https://www.daangn.com/kr/local-profile/%EA%B0%80%EC%B1%A0%EB%AA%BD%EB%95%85-jpde3cijumk5/) |
| 가챠온 | @gachaon.4887 | 보류 | 여수 미평로 점포와 계정 일치 미확인 |
| 가챠샵 성남동점 | @gachashop_ace_ulsan | 공개 유지 | 계정 소개에 울산 젊음의거리 76 2층 명시 · [출처](https://www.instagram.com/gachashop_ace_ulsan/) |
| 캡슐토이샵 | @gachashopohang | 보류 | 포항 중앙상가2길 점포와 계정 일치 미확인 · [출처](https://bbopmap.com/store/10808) |
| 가챠월드은행동놀거리 대전지하상가본점 | @gachaworld2025 | 공개 유지 | 별도 매장 안내에서 대전 지하상가본점과 동일 계정을 확인 · [출처](https://gachamap.vercel.app/shops/474) |
| 모담 위드 반다이가샤폰 춘천점 | @gashapon_modam_cc | 보류 | 춘천점과 해당 계정 일치 미확인 |
| 꽁주가챠 수원행궁점 | @ggongju_gacha_suwonhg | 공개 유지 | 지점 안내 주소와 정확한 계정 링크 일치 · [출처](https://www.takuroad.kr/shop/kkongjugachya-suwonhaenggungjeom) |
| 소품샵 곰돌당 | @gomdoldang | 공개 유지 | 계정 소개에 등촌역·양천구 목동 지번과 상호 명시 · [출처](https://www.instagram.com/gomdoldang/) |
| 고로고로 가챠 | @gorogoro_gacha | 공개 유지 | 계정 소개에 어반브릭스 1059호와 상호 명시 · [출처](https://www.instagram.com/gorogoro_gacha/) |
| 이세계피규어 아산점 | @isk_figures_asan | 보류 | 아산점 주소는 가맹점 자료에서 확인되나 동일 계정 근거 미확인 · [출처](https://www.asan.go.kr/main/cms/?PageNo=1269&m_mode=list&no=389&site_menu=02) |
| 가챠챠 | @jejugachacha._.v | 공개 유지 | 계정 소개에 제주 중문과 고유 상호 명시 · [출처](https://www.instagram.com/jejugachacha._.v/) |
| 코로코로 가챠 | @korokoro_gacha | 공개 유지 | 계정 소개에 신도림 테크노마트 B1 에스컬레이터·ATM 옆 명시 · [출처](https://www.instagram.com/korokoro_gacha/) |
| 쿠지 아카데미 | @kuji_academy | 공개 유지 | 별도 매장 안내의 대전 중앙로170번길 48과 계정 링크 일치 · [출처](https://www.takuroad.kr/shop/kujiakademi) |
| 쿠지머신 | @kujimachine | 공개 유지 | 계정 링크가 운영사 사이트로 연결되고 사이트가 부천 오프라인 매장 주소 명시 · [출처](https://kujimachine.com/offline) |
| 멧챠카와이가챠샵 | @metcha._.kawaii | 공개 유지 | 계정 소개에 울산 성남동 지점과 고유 상호 명시 · [출처](https://www.instagram.com/metcha._.kawaii/) |
| 넘버111 소품샵 | @number111.gift | 공개 유지 | 계정 소개에 미사강변남로 125와 101-111 명시 · [출처](https://www.instagram.com/number111.gift/) |
| 플콕가챠샵 | @playcuk_gacha | 보류 | 범계 실제 매장은 인허가 확인, 동일 계정 근거 미확인 · [출처](https://db114.kr/place/culture/view/C51_3830000_CDFF2241142025000001) |
| 플레이가챠 서현점 | @playgacha_seohyeon | 공개 유지 | 계정 소개에 서현점 명시 및 동일 매장 네이버 ID 역링크 · [출처](https://m.place.naver.com/place/1335741675/home) |
| 포토벨로 테이블 소품샵 | @portobello_table_ | 공개 유지 | 계정 소개에 김포한강7로 93 월드에비뉴 1층 명시 · [출처](https://www.instagram.com/portobello_table_/) |
| 룬룬가챠샵 | @run.run_gacha | 공개 유지 | 계정 소개에 경인로 372 201동 B1025호 명시 · [출처](https://www.instagram.com/run.run_gacha/) |
| 툰툰 소품샵 | @shop.toontoon | 공개 유지 | 계정 소개에 순천과 상호 툰툰 명시 · [출처](https://www.instagram.com/shop.toontoon/) |
| 소품플러스 | @sopumplus | 공개 유지 | 계정 원문에 밤리단길과 감각과조명소품플러스 표시 · [출처](https://pictame.com/en/discover/hashtag/%E3%83%90%E3%82%A4%E3%83%88%E3%83%9F%E3%83%BC%20%E7%A6%8F%E8%A2%8B) |
| 가챠샵 순천점 | @suncheongacha | 공개 유지 | 별도 매장 안내의 순천 중앙로 240 지하와 계정 링크 일치 · [출처](https://www.takuroad.kr/shop/gachyasyap-suncheonjeom) |
| 써니사이드가챠샵 | @sunnyside.gacha | 공개 유지 | 별도 매장 안내 전주객사4길 53과 계정 링크 일치 · [출처](https://www.takuroad.kr/shop/sseonisaideugachyasyap) |
| 토이마켓 | @toymarket01 | 공개 유지 | 매장 업체 프로필에 종로52길 18-1과 동일 계정 명시 · [출처](https://www.daangn.com/kr/local-profile/%ED%86%A0%EC%9D%B4%EB%A7%88%EC%BC%93-avp93odwkqfk/) |
| 토이스토리 천안점 | @toystory_cheonan | 공개 유지 | 계정 소개에 천안 먹거리11길 43과 상호 명시 · [출처](https://www.instagram.com/toystory_cheonan/) |
| 토이토이 가챠샵 교동점 | @toytoy_daegu | 공개 유지 | 계정 소개에 대구 교동2길 47과 교동점 명시 · [출처](https://www.instagram.com/toytoy_daegu/) |

## 운영 적용 확인

- 기존 자동 승인 73건 중 62건 공개 유지, 11건 보류. 공개 함수로 같은 73건을 조회해 결과 불일치 0건, 네이버 공개 73건을 확인했다. 앞서 가챠츠키 단건 보류는 이 집계와 별개다.
- Collector PR [#32](https://github.com/colin-ymh/gacha-collector/pull/32)를 운영 main에 병합했다. 새 후보는 비공개 저장하며, 예정된 재시도에서 기존 공개 검색에 실패한 네이버 미매칭 매장에는 정밀 검색을 추가한다.
- 신규 등록을 먼저 조사하고, 기존 미연결은 재시도 기한에 맞춰 처리한다. 네이버 플레이스 확정 전에는 인스타그램 후보를 연결하지 않는다.
- [운영 검증 실행](https://github.com/colin-ymh/gacha-collector/actions/runs/50050173742) 성공. 기한 도래 후보 389곳 중 한도 100곳을 조사했고, 100곳 모두 정밀 보완 검색을 수행했다. HTTP 요청 201회, 오류 0건. 이번 배치에서 새 네이버 연결과 인스타그램 후보는 없었고 재시도 상태가 저장됐다.
- 가챠츠키 단건도 이후 사용자 요청으로 운영 Collector의 정기 재조사 대상에 편입했다. 수동 보류를 수집기 관리 보류로 전환하고 다음 조회 가능 시각을 즉시로 설정했다. 공개 조회에서 네이버만 반환되며 기존 계정은 비공개 후보 기록으로 보존한다.
