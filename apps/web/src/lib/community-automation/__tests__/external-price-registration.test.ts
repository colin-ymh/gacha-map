// @vitest-environment node
import { describe, expect, it } from "vitest";
import { prepareExternalPriceRegistrations, type ReviewedExternalPrice } from "../external-price-registration";

// 실제 후기의 짧은 발췌. 전체 원문 검증 결과와 해시는 docs/examples에 별도 기록한다.
const candidate: ReviewedExternalPrice = {
  document: {
    url: "https://blog.naver.com/aria2890/224489791222", title: "텐바이텐 대학로점 후기",
    text: "매장명: 텐바이텐 대학로점(10X10)\n주소: 서울 종로구 대학로12길 31 자유빌딩 1층\n슈가바니즈 폭신폭신 마킹 액세서리 가챠\n가격은 1회 4,000원으로 표시되어 있었습니다.\n2026년 11월 21일 방문 당시의 1회 이용 가격이에요.",
    publishedAt: "2026-11-24T03:41:00.000Z", collectedAt: "2026-11-28T09:55:04.612Z",
  },
  shopName: "텐바이텐 대학로점", shopAddress: "서울 종로구 대학로12길 31",
  productId: "5503a255-804b-4683-88b8-174dec30b058", priceKrw: 4000,
  quotes: { shop: "매장명: 텐바이텐 대학로점(10X10)", address: "주소: 서울 종로구 대학로12길 31 자유빌딩 1층", product: "슈가바니즈 폭신폭신 마킹 액세서리 가챠", price: "가격은 1회 4,000원으로 표시되어 있었습니다." },
  observation: { date: "2026-11-21", quote: "2026년 11월 21일 방문 당시의 1회 이용 가격이에요." },
  review: { reviewer: "main-session", reviewedAt: "2026-11-28T10:00:00Z", shopConfirmed: true, productAndPriceConfirmed: true, note: "본문 및 기계 사진의 상품/4,000원 확인. 공식 상품 JAN 4570118184573 대조." },
};
const product = { id: candidate.productId, name: "슈가버니즈 폭신폭신 메지루시 액세서리", aliases: ["슈가바니즈 폭신폭신 마킹 액세서리"], seriesNames: ["슈가버니즈"], status: "active" as const };
const shop = { id: "10000000-0000-4000-a000-000000000001", name: candidate.shopName, address: candidate.shopAddress, status: "active" };
const context = { catalog: [product], shops: [shop], existing: [] as { shopId: string; productId: string }[], now: new Date("2026-11-28T10:01:00Z") };
const prepare = (c = candidate, ctx: Parameters<typeof prepareExternalPriceRegistrations>[1] = context) => prepareExternalPriceRegistrations([c], ctx);

describe("검수한 외부 가격 등록 준비", () => {
  it("실제 후기 발췌와 검수 별칭에서 등록 배치를 만든다", () => {
    const result = prepare();
    expect(result.registrations).toHaveLength(1);
    expect(result.registrations[0]).toMatchObject({ priceKrw: 4000, sourceKind: "external_blog", dateBasis: "observed", observedAt: "2026-11-20T15:00:00.000Z" });
    expect(result.databaseWrites).toBe(false);
    expect(result.registrations[0]).not.toHaveProperty("reported_by");
  });
  it("미등록 매장도 검증한 가격은 보존하고 등록만 보류한다", () => {
    const result = prepare(candidate, { ...context, shops: [] });
    expect(result.observations).toHaveLength(1);
    expect(result.registrations).toEqual([]);
    expect(result.held[0].reason).toBe("shop_registration_required");
  });
  it("방문일이 없으면 게시일 기준으로 분리하고 observedAt은 비운다", () => {
    const c = structuredClone(candidate); delete c.observation;
    expect(prepare(c).registrations[0]).toMatchObject({ dateBasis: "published", observedAt: null, publishedAt: c.document.publishedAt });
  });
  it("명시 날짜를 조작하거나 오래된 방문기를 새 게시일로 바꾸면 거절한다", () => {
    for (const date of ["2026-11-24", "2026-02-30", "2026-10-01"]) {
      const c = structuredClone(candidate); c.observation!.date = date;
      expect(prepare(c).registrations).toEqual([]);
    }
  });
  it("상품 별칭은 카탈로그에서 검수한 경우만 사용한다", () => {
    expect(prepare(candidate, { ...context, catalog: [{ ...product, aliases: [] }] }).observations).toEqual([]);
    expect(prepare(candidate, { ...context, catalog: [product, { ...product, id: "20000000-0000-4000-a000-000000000002" }] }).observations).toEqual([]);
  });
  it("시리즈 메타 누락은 검수 경로에서만 허용하며 탄수와 구성 수를 구분한다", () => {
    expect(prepare(candidate, { ...context, catalog: [{ ...product, seriesNames: [] }] }).registrations).toHaveLength(1);
    const c = structuredClone(candidate);
    c.document.text += "\n고양이 피규어 2(4종)\n고양이 피규어 20탄";
    const cat = [{ ...product, name: "고양이 피규어 2", aliases: [] }];
    c.quotes.product = "고양이 피규어 2(4종)";
    expect(prepare(c, { ...context, catalog: cat }).registrations).toHaveLength(1);
    c.quotes.product = "고양이 피규어 20탄";
    expect(prepare(c, { ...context, catalog: cat }).observations).toEqual([]);
  });
  it("다른 지점·비활성 상품·같은 주소 중복 매장을 차단한다", () => {
    expect(prepare(candidate, { ...context, shops: [shop, { ...shop, id: "duplicate" }] }).held[0].reason).toBe("ambiguous_shop");
    expect(prepare(candidate, { ...context, shops: [{ ...shop, name: "다른 가게" }] }).held[0].reason).toBe("shop_inactive_or_mismatched");
    expect(prepare(candidate, { ...context, catalog: [{ ...product, status: "inactive" }] }).observations).toEqual([]);
  });
  it("검수 누락·원문에 없는 인용·단위 미확인·할인가를 차단한다", () => {
    const c = structuredClone(candidate); c.review.productAndPriceConfirmed = false;
    expect(prepare(c).held[0].reason).toBe("review_required");
    c.review.productAndPriceConfirmed = true; c.quotes.price = "1회 4000원";
    expect(prepare(c).held[0].reason).toBe("quote_mismatch");
    for (const quote of ["가격은 4,000원입니다.", "11회 4,000원", "할인 1회 4,000원", "1회 5,000원"]) {
      c.quotes.price = quote; c.document.text += `\n${quote}`;
      expect(prepare(c).held[0].reason).toBe("per_draw_price_unsupported");
    }
  });
  it("기존 사용자/사업자/관리자 등록은 갱신하지 않는다", () => {
    expect(prepare(candidate, { ...context, existing: [{ shopId: shop.id, productId: product.id }] }).held[0].reason).toBe("existing_registration");
  });
  it("재실행 식별자는 같고 배치 중복과 가격 충돌을 구분한다", () => {
    expect(prepareExternalPriceRegistrations([candidate, candidate], context).observations).toHaveLength(1);
    expect(prepare().observations[0].id).toBe(prepare().observations[0].id);
    const other = structuredClone(candidate); other.priceKrw = 5000;
    other.document.text = other.document.text.replaceAll("4,000", "5,000"); other.quotes.price = other.quotes.price.replaceAll("4,000", "5,000");
    const result = prepareExternalPriceRegistrations([candidate, other], context);
    expect(result.registrations).toEqual([]);
    expect(result.held.map(h => h.reason)).toEqual(["conflicting_prices", "conflicting_prices"]);
  });
  it("미래 수집/검수 시각과 오래된 게시물을 거절한다", () => {
    const c = structuredClone(candidate); c.document.collectedAt = "2026-11-29T00:00:00Z";
    expect(prepare(c).held[0].reason).toBe("source_date_out_of_range");
    c.document.publishedAt = "2026-10-01T00:00:00Z";
    expect(prepare(c).registrations).toEqual([]);
  });
});
