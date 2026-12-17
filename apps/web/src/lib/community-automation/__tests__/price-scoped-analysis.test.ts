// @vitest-environment node
import { describe, expect, it } from "vitest";
import { analyzePriceSource } from "../price-source-analysis";
import { priceProductCandidates } from "../price-product-candidates";
import { buildPriceCatalogSnapshot, parsePriceCatalogSnapshot } from "../price-catalog-snapshot";
import { parseNaverArticle } from "../source-reader";

const now = new Date("2026-11-30T01:00:00Z");
const target = { region: "홍대" as const, naverPlaceId: "123456789", shop: { id: "10000000-0000-4000-a000-000000000001", name: "테스트샵 홍대점", address: "서울 마포구 양화로 188" }, aliases: ["테스트샵"], query: "테스트샵" };
const other = { placeId: "987654321", name: "다른샵", address: "서울 마포구 양화로 186" };
const place = { placeId: target.naverPlaceId, name: target.shop.name, address: target.shop.address };
const product = { id: "20000000-0000-4000-a000-000000000001", name: "고양이 피규어 2탄", status: "active" as const, aliases: ["Cat figures series 2"], seriesNames: ["고양이"] };
const second = { ...product, id: "20000000-0000-4000-a000-000000000002", name: "강아지 피규어 3탄", aliases: [], seriesNames: ["강아지"] };
const image = "https://mblogthumb-phinf.pstatic.net/a.jpg";
function doc(text: string) {
  return { url: "https://blog.naver.com/test_author/123", title: "매장 투어", text, bodyTextLength: text.length,
    places: [place, other], images: [image], publishedAt: "2026-11-29T00:00:00Z", collectedAt: now.toISOString() };
}

describe("매장 구간의 구매금액과 상품 후보", () => {
  it("원 없는 괄호 금액을 대상 지점에만 연결하고 이웃 매장 가격은 제외한다", () => {
    const d = doc("1. 테스트샵 홍대점\n테스트샵 홍대점\n서울 마포구 양화로 188\n구매)\n고양이 피규어 2탄 (4,000)\n강아지 피규어 3탄 (6,000)\n2. 다른샵\n다른샵\n구매)\n고양이 피규어 2탄은 1회 7,500원입니다.");
    const a = analyzePriceSource(d, [target], [product, second], now);
    expect(a.candidates.map(c => c.amountsKrw)).toEqual([[4000], [6000]]);
    expect(a.candidates.map(c => c.productCandidates[0].id)).toEqual([product.id, second.id]);
    expect(a.candidates.every(c => c.shopId === target.shop.id && c.unit === "unknown" && c.amountBasis === "parenthesized_purchase")).toBe(true);
    expect(a.candidates[0].reasons).toContain("currency_inferred_from_purchase_context");
    expect(a.excludedContexts).toContainEqual(expect.objectContaining({ reason: "other_shop_section" }));
  });
  it("각 가격 줄에서만 상품을 검색해 이웃 줄의 상품 후보를 섞지 않는다", () => {
    const d = doc("1. 테스트샵 홍대점\n구매)\n고양이 피규어 2탄 (4,000)\n강아지 피규어 3탄 (6,000)");
    const a = analyzePriceSource(d, [target], [product, second], now);
    expect(a.candidates[0].productCandidates).toEqual([{ id: product.id, name: product.name }]);
    expect(a.candidates[1].productCandidates).toEqual([{ id: second.id, name: second.name }]);
  });
  it("알 수 없는 번호 제목으로 넘어가면 이전 매장 가격을 이어 붙이지 않는다", () => {
    const a = analyzePriceSource(doc("1. 테스트샵 홍대점\n구매)\n고양이 피규어 2탄 (4,000)\n2. 이름 미확인 매장\n고양이 피규어 2탄 8,000원"), [target], [product], now);
    expect(a.candidates).toHaveLength(1); expect(a.excludedContexts[0].reason).toBe("unassigned_shop_section");
  });
  it("연도·개수·금액만 있는 괄호·엔화는 구매금액으로 만들지 않는다", () => {
    const a = analyzePriceSource(doc("1. 테스트샵 홍대점\n구매)\n고양이 피규어 2탄 (2026)\n고양이 피규어 2탄 (5개)\n(4,000)\n고양이 피규어 2탄 (5,000)円\n고양이 피규어 2탄 USD (4,000)"), [target], [product], now);
    expect(a.candidates).toEqual([]);
  });
  it("번호가 붙은 상품 구매 줄을 다음 매장 제목으로 오인하지 않는다", () => {
    const a = analyzePriceSource(doc("1. 테스트샵 홍대점\n구매)\n1. 고양이 피규어 2탄 (4,000)"), [target], [product], now);
    expect(a.candidates[0].shopId).toBe(target.shop.id);
  });
  it("단일 매장 구간의 본문 이름/주소가 같아도 확인된 플레이스 ID가 다르면 연결하지 않는다", () => {
    const d = { ...doc("테스트샵 홍대점 서울 마포구 양화로 188\n구매)\n고양이 피규어 2탄 (4,000)"), places: [{ ...place, placeId: "444444444" }] };
    const a = analyzePriceSource(d, [target], [product], now);
    expect(a.candidates.every(c => c.shopId === null)).toBe(true);
  });
  it("구매 문맥이 없는 숫자와 다른 탄수·시리즈만 맞는 상품을 확정하지 않는다", () => {
    expect(analyzePriceSource(doc("1. 테스트샵 홍대점\n고양이 피규어 2탄 (4,000)"), [target], [product], now).candidates).toEqual([]);
    expect(priceProductCandidates("고양이 피규어 20탄", [product]).products).toEqual([]);
    expect(priceProductCandidates("고양이 새로운 상품", [product]).basis).toBe("series_only");
  });
  it("같은 이름의 여러 상품은 모호성을 보존한다", () => {
    const a = analyzePriceSource(doc("1. 테스트샵 홍대점\n구매)\n고양이 피규어 2탄 (4,000)"), [target], [product, { ...product, id: second.id }], now);
    expect(a.candidates[0].productCandidates).toHaveLength(2);
    expect(a.candidates[0].reasons).toContain("product_missing_or_ambiguous");
  });
  it("사진은 같은 매장 구간의 가장 가까운 가격에만 붙이고 상품 판독 완료로 만들지 않는다", () => {
    const text = "1. 테스트샵 홍대점\n구매)\n고양이 피규어 2탄 (4,000)\n강아지 피규어 3탄 (6,000)\n2. 다른샵\n구매)\n고양이 피규어 2탄 (7,500)";
    const d = { ...doc(text), images: [image, image.replace("a.jpg", "b.jpg")], imageLocations: [{ url: image, offset: text.indexOf("고양이") }, { url: image.replace("a.jpg", "b.jpg"), offset: text.lastIndexOf("고양이") }] };
    const a = analyzePriceSource(d, [target], [product, second], now);
    expect(a.candidates[0].imageEvidence).toEqual([{ url: image, distance: 0, relation: "same_shop_section", productConfirmed: false }]);
    expect(a.candidates[1].imageEvidence).toEqual([]);
    expect(analyzePriceSource({ ...d, imageLocations: undefined }, [target], [product], now).candidates[0].imageEvidence).toEqual([]);
  });
  it("HTML 파서가 사진 위치를 본문 좌표로 보존하고 끝에 붙인 지도 메타는 구간에서 제외한다", () => {
    const map = `<a data-linktype="map" data-linkdata='${JSON.stringify({ ...place, searchEngine: "naver" })}'>${place.name}</a>`;
    const raw = `<meta property="og:title" content="후기"><meta property="article:published_time" content="2026-11-29T00:00:00Z"><div class="se-main-container"><p>1. ${place.name}</p>${map}<p>${place.address}</p><p>구매)</p><p>고양이 피규어 2탄 (4,000)</p><img class="se-image-resource" src="${image}"><p>매장의 다양한 상품과 기계 가격표를 확인하고 구매한 후기 기록입니다.</p></div>`;
    const d = parseNaverArticle("https://blog.naver.com/test_author/123", raw, now.toISOString());
    expect(d.imageLocations?.[0].offset).toBeLessThan(d.bodyTextLength!);
    expect(d.placeLocations?.[0].placeId).toBe(place.placeId);
    const a = analyzePriceSource(d, [target], [product], now);
    expect(a.sections.at(-1)?.end).toBe(d.bodyTextLength); expect(a.candidates[0].imageEvidence[0].url).toBe(image);
  });
});

describe("최신 전체 카탈로그 스냅샷", () => {
  const raw = () => ({ version: 1, source: "supabase_active_products", capturedAt: "2026-11-30T00:00:00Z", taxonomyCapturedAt: "2026-11-30T00:00:00Z", total: 1,
    rows: [{ id: product.id, name: "Cat figures series 2", name_ko: product.name, name_ja: "ねこフィギュア2", status: "active", jan_code: "4582769832185000", name_parts: { series: { ko: "고양이", ja: "ねこ" } }, taxonomy: { series: [], lines: [] } }] });
  it("전체 개수와 한국어/원어·시리즈를 보존하고 16자리 코드는 유효 JAN으로 자르지 않는다", () => {
    const s = buildPriceCatalogSnapshot(raw(), now);
    expect(s.products[0]).toMatchObject({ name: product.name, aliases: ["Cat figures series 2", "ねこフィギュア2"], seriesNames: ["고양이", "ねこ"], janCodes: [] });
    expect(s.coverage).toEqual({ validJanProducts: 0, unsupportedJanProducts: 1 });
    expect(parsePriceCatalogSnapshot(s, now)).toEqual(s);
  });
  it("오래된 배열·만료·미래·누락 페이지·중복 ID를 거절한다", () => {
    expect(() => parsePriceCatalogSnapshot([product], now)).toThrow();
    for (const patch of [{ capturedAt: "2026-11-28T00:00:00Z" }, { capturedAt: "2026-12-01T00:00:00Z" }, { total: 2 }, { total: 2, rows: [...raw().rows, ...raw().rows] }]) expect(() => buildPriceCatalogSnapshot({ ...raw(), ...patch }, now)).toThrow();
  });
  it("정상 JAN 체크섬과 잘못된 JAN을 구분하고 한 글자 상품도 누락하지 않는다", () => {
    const r = raw(); r.rows[0].jan_code = "4582769832185";
    expect(buildPriceCatalogSnapshot(r, now).coverage.validJanProducts).toBe(1);
    r.rows[0].jan_code = "4582769832186";
    expect(buildPriceCatalogSnapshot(r, now).coverage.validJanProducts).toBe(0);
    Object.assign(r.rows[0], { name: "石", name_ko: "돌", name_ja: "石" });
    expect(buildPriceCatalogSnapshot(r, now).products[0].name).toBe("돌");
  });
});
