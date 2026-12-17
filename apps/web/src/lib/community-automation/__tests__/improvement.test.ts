// @vitest-environment node
import { mkdtemp, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { buildEvidenceSegments, evidenceQuotesValid, materializeEvidence, selectedEvidenceSegments } from "../evidence";
import { rankBlogCandidates, type BlogCandidate } from "../discovery";
import { createResearchCache } from "../cache";
import { partitionExtraction, researchSources, type ResearchModel, type ResearchTarget } from "../research";
import { buildPlan } from "../planner";
import { parseNaverArticle, type SourceDocument } from "../source-reader";
import { advertisementStatus } from "../policy";

const now = new Date("2026-11-24T03:00:00Z");
const shop = { id: "10000000-0000-4000-a000-000000000001", name: "테스트샵 홍대점", address: "서울 마포구 양화로 188" };
const product = { id: "20000000-0000-4000-a000-000000000001", name: "고양이 피규어 3탄" };
const target: ResearchTarget = { shop, products: [product] };
const doc: SourceDocument = { url: "https://blog.naver.com/test_author/123", title: "테스트샵 후기", text: "테스트샵 홍대점은 서울 마포구 양화로 188에 있습니다.\n캐릭터별로 상품을 볼 수 있고 가격표를 확인할 수 있습니다.\n2026년 11월 22일 방문 기록입니다.\n고양이 피규어 3탄은 5,000원입니다.", publishedAt: "2026-11-23T00:00:00Z", collectedAt: "2026-11-24T00:00:00Z" };
const segments = buildEvidenceSegments(doc);
const wire = { version: 2, shopEvidenceIds: [segments[0].id], addressEvidenceIds: [segments[0].id], summary: "캐릭터별 상품과 가격표를 확인할 수 있다는 후기입니다.", summaryEvidenceIds: [segments[1].id], adStatus: "not_detected", adEvidenceIds: [], products: [{ productId: product.id, evidenceIds: [segments[3].id] }], prices: [{ productId: product.id, amountKrw: 5000, evidenceIds: [segments[3].id], observedDate: "2026-11-22", dateEvidenceIds: [segments[2].id] }] };
const extraction = () => materializeEvidence(doc, wire);
const model = (): ResearchModel => ({ name: "test-model", extract: vi.fn().mockResolvedValue(extraction()), verify: vi.fn().mockResolvedValue({ supported: true, sponsored: false }), usage: [] });
const config = { actors: [{ id: "30000000-0000-4000-a000-000000000001", nickname: "테스트" }], limits: { reviews: 3, prices: 3, wishlists: 5 } };

function candidate(changes: Partial<BlogCandidate> = {}): BlogCandidate {
  return { url: doc.url, title: "테스트샵 홍대점 방문 후기", snippet: "테스트샵 홍대점 소개", publishedDate: "20261123", authorUrl: "", collectedAt: doc.collectedAt, reviewed: false, ...changes };
}

describe("검색과 근거 선택 개선", () => {
  it("검색 상위 순서가 아니라 매장·후기 관련도로 순위를 정한다", () => {
    const result = rankBlogCandidates([
      candidate({ url: "https://blog.naver.com/food/111", title: "버거 맛집", snippet: "테스트샵 홍대점 근처 식당" }),
      candidate(), candidate({ url: "https://blog.naver.com/other/333", title: "애견동반 식당 목록", snippet: "서울 식당" }),
    ], shop, now);
    expect(result.selected[0].url).toBe(doc.url);
    expect(result.selected).toHaveLength(2);
    expect(result.skipped[0].reason).toBe("shop_not_mentioned");
  });

  it("동일 게시물·날짜 불명·오래된 글을 원문 예산 전에 거른다", () => {
    const result = rankBlogCandidates([candidate(), candidate({ url: doc.url + "?tracking=1" }), candidate({ url: "https://blog.naver.com/old/222", publishedDate: "20260101" }), candidate({ url: "https://blog.naver.com/unknown/333", publishedDate: "" })], shop, now);
    expect(result.selected).toHaveLength(1);
    expect(result.skipped).toHaveLength(2);
  });

  it("PostView와 모바일 URL도 동일 게시물로 묶는다", () => {
    const result = rankBlogCandidates([candidate(), candidate({ url: "https://m.blog.naver.com/test_author/123" }), candidate({ url: "https://blog.naver.com/PostView.naver?blogId=test_author&logNo=123" })], shop, now);
    expect(result.selected).toHaveLength(1);
  });

  it("문단 ID는 원문 위치와 해시를 보존하고 인용은 코드가 만든다", () => {
    for (const s of segments) expect(doc.text.slice(s.start, s.end)).toBe(s.text);
    const e = extraction();
    expect(e.summaryQuote).toBe(segments[1].text);
    expect(evidenceQuotesValid(doc, e)).toBe(true);
    expect(evidenceQuotesValid({ ...doc, text: doc.text + "수정" }, e)).toBe(false);
    expect(evidenceQuotesValid(doc, { ...e, summaryQuote: "없는 내용" })).toBe(false);
  });

  it("다른 문서/없는 ID/중복 ID는 거절한다", () => {
    expect(() => materializeEvidence(doc, { ...wire, summaryEvidenceIds: ["foreign:p1"] })).toThrow();
    expect(() => materializeEvidence(doc, { ...wire, addressEvidenceIds: [segments[0].id, segments[0].id] })).toThrow();
  });

  it("긴 본문 끝의 지도 근거도 입력 예산 안에서 우선 보존한다", () => {
    const intro = Array.from({ length: 70 }, () => `${shop.name} ${"상품을 살펴볼 수 있습니다. ".repeat(10)}`).join("\n");
    const map = `지도 정보: ${shop.name} / ${shop.address}`;
    const long = { ...doc, text: `${intro}\n${map}`, mapRanges: [{ start: intro.length + 1, end: intro.length + 1 + map.length }] };
    const selected = selectedEvidenceSegments(long, target);
    expect(selected.some(s => s.kind === "map")).toBe(true);
    expect(selected.reduce((sum, s) => sum + s.text.length, 0)).toBeLessThanOrEqual(10_000);
  });

  it("광고와 부정 표현을 구분하고 모호한 경우 보류한다", () => {
    expect(advertisementStatus("소정의 원고료를 제공받았습니다.")).toBe("disclosed");
    expect(advertisementStatus("협찬이 아닙니다. 직접 확인했습니다.")).toBe("unclear");
    expect(advertisementStatus(doc.text)).toBe("not_detected");
  });

  it("본문에 실제 포함된 지도 주소를 별도 근거로 읽는다", () => {
    const data = JSON.stringify({ type: "map", name: shop.name, address: shop.address }).replace(/"/g, "&quot;");
    const html = `<meta property="og:title" content="후기"><meta property="article:published_time" content="2026-11-23T00:00:00Z"><div class="se-main-container"><p>${"상품을 소개하는 내용입니다. ".repeat(8)}</p><a data-linkdata="${data}">지도</a></div>`;
    const parsed = parseNaverArticle(doc.url, html, doc.collectedAt);
    expect(parsed.text).toContain(`지도 정보: ${shop.name} / ${shop.address}`);
    expect(buildEvidenceSegments(parsed).some(s => s.kind === "map")).toBe(true);
  });
});

describe("부분 채택·날짜·진단", () => {
  it("가격이 잘못됐어도 근거 있는 리뷰는 보존한다", () => {
    const e = extraction(); e.prices[0].amountKrw = 6000;
    const result = partitionExtraction(doc, target, e, now);
    expect(result.fatal).toBeUndefined();
    expect(result.extraction.summary).toBe(wire.summary);
    expect(result.extraction.prices).toEqual([]);
    expect(result.issues).toContain("원화 금액 근거 불일치");
    expect(evidenceQuotesValid(doc, result.extraction)).toBe(true);
  });

  it("요약 실패 원인을 구분하고 가격은 별도로 평가한다", () => {
    const e = extraction(); e.summary = "제가 방문했는데 좋았어요.";
    const result = partitionExtraction(doc, target, e, now);
    expect(result.issues).toContain("리뷰 직접 경험 표현");
    expect(result.extraction.summary).toBeNull();
    expect(result.extraction.prices).toHaveLength(1);
  });

  it("60일 매장 소개는 남기고 오래된 가격·트렌드에는 쓰지 않는다", () => {
    const sources = [1, 2, 3].map(i => ({ id: `s${i}`, url: `https://blog.naver.com/author${i}/123`, platform: "naver_blog" as const, authorKey: `author${i}`, publishedAt: "2026-09-25T00:00:00Z", collectedAt: doc.collectedAt, shopId: shop.id, productIds: [product.id], reviewed: true, shopMatchConfirmed: true, sponsored: false, summary: "상품별 가격표가 있다는 후기입니다.", prices: [{ productId: product.id, priceKrw: 5000, observedAt: "2026-09-25T00:00:00Z", evidenceText: "5000원" }] }));
    const plan = buildPlan({ version: 1, shops: [shop], products: [product], sources }, config, now);
    expect(plan.actions.map(a => a.kind)).toEqual(["review"]);
  });

  it("거절된 추출 결과와 원인·단계를 보관한다", async () => {
    const m = model();
    vi.mocked(m.extract).mockResolvedValue({ ...extraction(), shopNameQuote: "없는 상호" });
    const result = await researchSources({ version: 1, maxDocuments: 1, targets: [{ ...target, urls: [doc.url] }] }, { model: m, read: async () => doc, search: async () => [], now: () => now });
    expect(result.sources).toEqual([]);
    expect(result.research.audits[0]).toMatchObject({ stage: "grounding", status: "rejected" });
    expect(result.research.audits[0].rawExtraction).toBeDefined();
  });

  it("매장별로 번갈아 조사해 첫 매장이 예산을 독점하지 않는다", async () => {
    const read = vi.fn().mockResolvedValue(doc);
    const m = model();
    const second = { ...target, shop: { ...shop, id: "10000000-0000-4000-a000-000000000002", address: "서울 마포구 양화로 999" }, urls: ["https://blog.naver.com/second/789"] };
    await researchSources({ version: 1, maxDocuments: 2, targets: [{ ...target, urls: [doc.url, "https://blog.naver.com/first/456"] }, second] }, { read, model: m, search: async () => [], now: () => now });
    expect(read.mock.calls.map(([url]) => url)).toEqual([doc.url, second.urls[0]]);
  });

  it("한 투어 글에서 지점별 근거를 따로 보존하고 원문은 한 번만 읽는다", async () => {
    const secondShop = { ...shop, id: "10000000-0000-4000-a000-000000000002", name: "다른샵 합정점", address: "서울 마포구 독막로 22" };
    const multi = { ...doc, text: `${doc.text}\n${secondShop.name}은 ${secondShop.address}에 있습니다.\n넓은 공간에서 여러 종류의 상품을 구경할 수 있습니다.` };
    const parts = buildEvidenceSegments(multi);
    const m = model();
    vi.mocked(m.extract).mockImplementation(async (_, t) => {
      const second = t.shop.id === secondShop.id;
      return materializeEvidence(multi, { ...wire, shopEvidenceIds: [parts[second ? 4 : 0].id], addressEvidenceIds: [parts[second ? 4 : 0].id], summaryEvidenceIds: [parts[second ? 5 : 1].id], products: [], prices: [] });
    });
    const read = vi.fn().mockResolvedValue(multi);
    const result = await researchSources({ version: 1, maxDocuments: 2, targets: [{ ...target, urls: [doc.url] }, { shop: secondShop, products: [], urls: [doc.url] }] }, { read, model: m, search: async () => [], now: () => now });
    expect(result.sources).toHaveLength(2);
    expect(new Set(result.sources.map(s => s.id)).size).toBe(2);
    expect(read).toHaveBeenCalledTimes(1);
    expect(buildPlan(result, config, now).actions.filter(a => a.kind === "review")).toHaveLength(2);
  });

  it("2차 검증도 요약과 가격을 독립적으로 채택한다", async () => {
    const m = model();
    vi.mocked(m.verify).mockResolvedValue({ supported: false, shopSupported: true, reviewSupported: false, supportedPriceProductIds: [product.id], sponsored: false });
    const result = await researchSources({ version: 1, maxDocuments: 1, targets: [{ ...target, urls: [doc.url] }] }, { model: m, search: async () => [], read: async () => doc, now: () => now });
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].summary).toBeUndefined();
    expect(result.sources[0].prices).toHaveLength(1);
  });
});

describe("캐시 재사용", () => {
  it("유효 결과만 재사용하고 만료되면 지운다", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gacha-research-cache-test-"));
    let time = 1000;
    const cache = createResearchCache(directory, () => time, 100);
    await cache.set("key", { value: 1 });
    expect(await cache.get("key")).toEqual({ value: 1 });
    const [file] = await readdir(directory);
    expect((await stat(join(directory, file))).mode & 0o777).toBe(0o600);
    time = 1101;
    expect(await cache.get("key")).toBeNull();
    expect(await readdir(directory)).toEqual([]);
  });

  it("다시 읽지 않는 만료 항목도 시작 시 정리한다", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gacha-research-prune-test-"));
    let time = 1000;
    const cache = createResearchCache(directory, () => time, 100);
    await cache.set("unused", { text: "과거 자료" });
    time = 1200;
    await cache.prune();
    expect(await readdir(directory)).toEqual([]);
  });

  it("같은 원문·대상은 AI 재호출 없이 재생한다", async () => {
    const directory = await mkdtemp(join(tmpdir(), "gacha-research-replay-test-"));
    const cache = createResearchCache(directory);
    const m = model();
    const run = () => researchSources({ version: 1, maxDocuments: 1, targets: [{ ...target, urls: [doc.url] }] }, { cache, model: m, search: async () => [], read: async () => doc, now: () => now });
    expect((await run()).sources).toHaveLength(1);
    const replay = await run();
    expect(replay.sources).toHaveLength(1);
    expect(replay.research.modelCalls).toBe(0);
    expect(m.extract).toHaveBeenCalledTimes(1);
    expect(m.verify).toHaveBeenCalledTimes(1);
  });
});
