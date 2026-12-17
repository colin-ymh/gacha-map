// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildExternalPriceProposals, parsePriceCatalog, selectPriceProducts } from "../external-prices";
import { researchSources, type ResearchResult } from "../research";

const product = { id: "20000000-0000-4000-a000-000000000001", name: "고양이 피규어 1탄", status: "active" as const, seriesNames: ["고양이"] };
const other = { ...product, id: "20000000-0000-4000-a000-000000000002" };
const shop = { id: "10000000-0000-4000-a000-000000000001", name: "테스트샵 홍대점", address: "서울 마포구 양화로 188" };
const now = new Date("2026-11-27T03:00:00Z");
const doc = { url: "https://blog.naver.com/test_author/123", title: "가격 기록", text: "테스트샵 홍대점 서울 마포구 양화로 188에 방문했습니다.\n2026년 11월 26일 방문하여 가격을 확인했습니다.\n고양이 피규어 1탄은 1회 5,000원입니다. 여러 종류의 가챠 기계가 있었습니다.", publishedAt: "2026-11-26T08:00:00Z", collectedAt: now.toISOString() };
const extraction = { shopNameQuote: "테스트샵 홍대점", addressQuote: "서울 마포구 양화로 188", summary: null, summaryQuote: null, sponsored: false, products: [{ productId: product.id, nameQuote: product.name }], prices: [{ productId: product.id, amountKrw: 5000, quote: "고양이 피규어 1탄은 1회 5,000원입니다.", observedDate: "2026-11-26", dateQuote: "2026년 11월 26일 방문하여 가격을 확인했습니다." }] };

async function collect(text = doc.text) {
  const model = { name: "test", extract: vi.fn().mockResolvedValue(extraction), verify: vi.fn().mockResolvedValue({ shopSupported: true, sponsored: false, reviewSupported: false, supportedPriceProductIds: [product.id] }) };
  const result = await researchSources({ version: 1, maxDocuments: 1, targets: [{ shop, products: [], urls: [doc.url] }] }, { model, priceCatalog: [product], now: () => now, search: async () => [], read: async () => ({ ...doc, text }) });
  return { result, model };
}

describe("외부 가격 수집", () => {
  it("빈 매장 상품 목록에서도 활성 마스터를 골라 출처 가격 후보를 만든다", async () => {
    const { result, model } = await collect();
    expect(model.extract.mock.calls[0][1].products).toEqual([{ id: product.id, name: product.name }]);
    const output = buildExternalPriceProposals(result);
    expect(output.proposals).toHaveLength(1);
    expect(output.proposals[0]).toMatchObject({ priceKrw: 5000, unit: "per_draw", sourceKind: "external_blog", observedAt: "2026-11-25T15:00:00.000Z", status: "proposed" });
    expect(output.databaseWrites).toBe(false);
    expect(output.proposals[0]).not.toHaveProperty("reported_by");
  });
  it("미매칭은 AI를 호출하지 않는다", async () => {
    const { result, model } = await collect(doc.text.replaceAll(product.name, "고양이 피규어 2탄"));
    expect(model.extract).not.toHaveBeenCalled();
    expect(result.research.audits[0].code).toBe("catalog_match_missing");
  });
  it("비활성·IP만 일치·다른 탄수는 연결하지 않는다", () => {
    expect(selectPriceProducts("고양이 피규어 10탄", [product]).products).toEqual([]);
    expect(selectPriceProducts("고양이", [product]).products).toEqual([]);
    expect(selectPriceProducts(product.name, [{ ...product, status: "inactive" }]).products).toEqual([]);
  });
  it("동일 이름과 별칭은 임의로 한 상품을 고르지 않는다", () => {
    expect(selectPriceProducts(product.name, [product, other]).products).toEqual([]);
    expect(selectPriceProducts("고양이 굿즈 시리즈", [{ ...product, aliases: ["고양이 굿즈 시리즈"] }, { ...other, aliases: ["고양이 굿즈 시리즈"] }]).held).toHaveLength(1);
  });
  it("상품명이 IP명만으로 번역된 경우 자동 연결하지 않는다", () => {
    expect(selectPriceProducts("나의 히어로 아카데미아 1회 5000원", [{ ...product, name: "나의 히어로 아카데미아", seriesNames: ["나의 히어로 아카데미아"] }]).products).toEqual([]);
    expect(selectPriceProducts("시나모롤", [{ ...product, name: "시나모롤" }]).products).toEqual([]);
    expect(selectPriceProducts(product.name, [{ ...product, seriesNames: undefined }]).products).toEqual([]);
    const selected = selectPriceProducts("시나모롤 사계절 마스코트 컬렉션", [{ ...product, name: "시나모롤", seriesNames: ["시나모롤"], aliases: ["시나모롤 사계절 마스코트 컬렉션"] }]);
    expect(selected.products[0].name).toBe("시나모롤 사계절 마스코트 컬렉션");
    expect(selected.productAliases[product.id]).not.toContain("시나모롤");
  });
  it("카탈로그 중복과 상태 누락은 거절한다", () => {
    expect(() => parsePriceCatalog([product, product])).toThrow();
    expect(() => parsePriceCatalog([{ id: product.id, name: product.name }])).toThrow();
  });
  it("과다 상품 선택은 자르지 않고 보류한다", () => {
    const products = Array.from({ length: 31 }, (_, i) => ({ ...product, id: `p${i}`, name: `고양이 시리즈 ${i}탄` }));
    expect(selectPriceProducts(products.map(p => p.name).join("\n"), products).held).toContain("too_many_products");
  });
  it.each(["고양이 피규어 1탄 5000원", "고양이 피규어 1탄 세트 1회 5000원", "고양이 피규어 1탄 할인 1회 5000원", "고양이 피규어 1탄 11회 5000원", "1회 도전했다. 고양이 피규어 1탄 5000원"])("단위 불명/비표준 가격을 보류한다: %s", async quote => {
    const { result } = await collect();
    result.sources[0].prices[0].evidenceText = quote;
    expect(buildExternalPriceProposals(result).proposals).toHaveLength(0);
  });
  it("충돌 금액을 보류하고 동일 관찰은 중복 제거한다", async () => {
    const { result } = await collect();
    const duplicate = structuredClone(result.sources[0]);
    result.sources.push(duplicate);
    expect(buildExternalPriceProposals(result).proposals).toHaveLength(1);
    duplicate.prices[0].priceKrw = 6000;
    expect(buildExternalPriceProposals(result).held).toHaveLength(2);
  });
  it("모델이 게시일을 관찰일로 대신 쓰면 검증에서 제외한다", async () => {
    const { result } = await collect(doc.text.replace("2026년 11월 26일 방문하여 가격을 확인했습니다.", "오늘은 가격을 소개합니다."));
    expect(buildExternalPriceProposals(result as ResearchResult).proposals).toHaveLength(0);
  });
});
