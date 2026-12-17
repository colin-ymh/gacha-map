// @vitest-environment node
import { mkdtemp, readFile, writeFile, unlink, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { parsePriceCollectionState, withPriceCollectionStore } from "../price-collection-store";
import { discoverPriceSourceQueue, parsePriceResearchTargets, buildPriceSourceQueue, parsePriceSourceQueue, type PriceResearchTarget } from "../price-source-collection";
import { analyzePriceSource, withReviewedPriceAliases } from "../price-source-analysis";
import { naverArticleImages, parseNaverArticle } from "../source-reader";
import type { BlogCandidate } from "../discovery";

const now = new Date("2026-11-29T03:00:00Z");
const shopId = "10000000-0000-4000-a000-000000000001";
const productId = "20000000-0000-4000-a000-000000000001";
const target: PriceResearchTarget = { region: "홍대", shop: { id: shopId, name: "테스트샵 홍대점", address: "서울 마포구 양화로 188" }, aliases: ["테스트샵"], query: "테스트샵 홍대 가격" };
const item = { url: "https://blog.naver.com/test_author/123", title: "테스트샵 홍대점 가격 후기", publishedDate: "20261128", targetIds: [shopId] };
const doc = { url: item.url, title: item.title, text: "테스트샵 홍대점 서울 마포구 양화로 188\n2026년 11월 28일 방문 기록입니다.\n고양이 피규어 2탄은 1회 5,000원입니다.\n상품마다 가격과 종류가 다르므로 구매 전에 확인해야 합니다. 여러 종류의 가챠가 있습니다.", publishedAt: "2026-11-28T02:00:00Z", collectedAt: "2026-11-29T02:00:00Z" };
const product = { id: productId, name: "고양이 피규어 2탄", status: "active" as const, seriesNames: ["고양이"] };
const temp = () => mkdtemp(join(tmpdir(), "gacha-price-test-"));
const candidate = (url = item.url): BlogCandidate => ({ url, title: item.title, snippet: "테스트샵 홍대점 가격", authorUrl: "https://blog.naver.com/test_author", publishedDate: item.publishedDate, collectedAt: now.toISOString(), reviewed: false });

describe("가격 조사 영속 처리 이력", () => {
  it("다른 프로세스에서 재실행하고 원문 파일이 없어져도 완료 글을 재요청하지 않는다", async () => {
    const dir = await temp(), reader = vi.fn().mockResolvedValue(doc);
    await withPriceCollectionStore(dir, async s => { expect((await s.consume(item, reader)).status).toBe("read"); });
    const file = (await readdir(dir)).find(f => f.endsWith(".document.json"))!;
    await unlink(join(dir, file));
    await withPriceCollectionStore(dir, async s => { expect(s.canRead(item.url)).toBe(false); expect((await s.consume(item, reader)).status).toBe("skipped"); });
    expect(reader).toHaveBeenCalledTimes(1);
  });
  it("수정된 글과 캐시가 오래된 글도 재요청하지 않는다", async () => {
    const dir = await temp(), reader = vi.fn().mockResolvedValue({ ...doc, collectedAt: "2020-01-01T00:00:00Z" });
    await withPriceCollectionStore(dir, async s => { await s.consume(item, reader); });
    reader.mockResolvedValue({ ...doc, text: doc.text.replace("5,000", "9,000") });
    await withPriceCollectionStore(dir, async s => { await s.consume(item, reader); });
    expect(reader).toHaveBeenCalledTimes(1);
  });
  it("최초 읽기 실패만 누적 두 번 시도한다", async () => {
    const dir = await temp(), reader = vi.fn().mockRejectedValue(new Error("network"));
    for (let i = 0; i < 3; i++) await withPriceCollectionStore(dir, async s => { await s.consume(item, reader); });
    expect(reader).toHaveBeenCalledTimes(2);
    const state = JSON.parse(await readFile(join(dir, "state.json"), "utf8"));
    expect(state.posts[0]).toMatchObject({ attempts: 2, status: "failed" });
  });
  it("발행일 실패와 네트워크 실패를 원시 오류 노출 없이 구분한다", async () => {
    await withPriceCollectionStore(await temp(), async s => {
      expect(await s.consume(item, async () => { throw Error("발행 시각을 확인할 수 없습니다."); })).toMatchObject({ reason: "document_publication_invalid" });
      const another = { ...item, url: "https://blog.naver.com/test_author/456" };
      expect(await s.consume(another, async () => { throw Error("fetch failed: sensitive upstream detail"); })).toMatchObject({ reason: "document_network_failed" });
    });
  });
  it("원문 저장 후 상태 기록 전 중단된 두 번째 시도도 네트워크 없이 복구한다", async () => {
    const dir = await temp(), reader = vi.fn();
    await writeFile(join(dir, "state.json"), JSON.stringify({ version: 1, sources: [], posts: [{ url: item.url, targetIds: [shopId], status: "failed", attempts: 2, updatedAt: now.toISOString() }] }));
    const key = createHash("sha256").update(item.url).digest("hex");
    await writeFile(join(dir, `${key}.document.json`), JSON.stringify(doc));
    await withPriceCollectionStore(dir, async s => { expect(s.state.posts[0].status).toBe("read"); expect(s.state.sources[0].tracking).toBe(false); await s.consume(item, reader); });
    expect(reader).not.toHaveBeenCalled();
  });
  it("상태 파일 손상과 분실을 빈 이력으로 처리하지 않는다", async () => {
    const dir = await temp(); await writeFile(join(dir, "state.json"), "{");
    await expect(withPriceCollectionStore(dir, async () => {})).rejects.toThrow();
    await unlink(join(dir, "state.json")); await writeFile(join(dir, "orphan.document.json"), "{}");
    await expect(withPriceCollectionStore(dir, async () => {})).rejects.toThrow("이력");
  });
  it("저장 실패는 읽기 실패로 숨기지 않고 실행을 중단한다", async () => {
    const dir = await temp(), reader = vi.fn().mockResolvedValue(doc);
    await expect(withPriceCollectionStore(dir, async s => {
      const save = s.saveJson.bind(s);
      vi.spyOn(s, "saveJson").mockImplementation(async (name, value) => { if (name.endsWith(".document.json")) throw Error("disk"); await save(name, value); });
      await s.consume(item, reader);
    })).rejects.toThrow("disk");
  });
  it("동시 실행 잠금을 지키고 종료 후 해제한다", async () => {
    const dir = await temp();
    await withPriceCollectionStore(dir, async () => { await expect(withPriceCollectionStore(dir, async () => {})).rejects.toThrow("잠금"); });
    await expect(withPriceCollectionStore(dir, async () => "ok")).resolves.toBe("ok");
  });
  it("읽은 출처를 추적하기 전에 명시적 추적 사유와 관련 매장을 요구한다", async () => {
    await withPriceCollectionStore(await temp(), async s => {
      await s.consume(item, async () => doc);
      expect(s.state.sources[0].tracking).toBe(false);
      await expect(s.track("test_author", [productId], "검수")).rejects.toThrow();
      await expect(s.track("test_author", [shopId], "")).rejects.toThrow();
      await s.track("test_author", [shopId], "상품/가격 근거를 확인한 작성자");
      expect(s.state.sources[0].tracking).toBe(true);
    });
  });
  it("분석 완료 이력과 비공개 파일 권한을 저장한다", async () => {
    const dir = await temp();
    await withPriceCollectionStore(dir, async s => {
      await s.consume(item, async () => doc); await s.saveAnalysis(item.url, { status: "needs_review" });
      expect(s.state.posts[0].status).toBe("analyzed");
      expect((await stat(join(dir, "state.json"))).mode & 0o777).toBe(0o600);
      await expect(s.saveJson("../bad.json", {})).rejects.toThrow();
    });
  });
  it("추적 작성자의 다음 글을 읽어도 출처 중복이나 추적 매장 자동 확대가 없다", async () => {
    const dir = await temp();
    await withPriceCollectionStore(dir, async s => {
      await s.consume(item, async () => doc); await s.track("test_author", [shopId], "검수 완료");
      const next = { ...item, url: "https://blog.naver.com/test_author/456", targetIds: [productId] };
      await s.consume(next, async () => ({ ...doc, url: next.url }));
      expect(s.state.sources).toHaveLength(1); expect(s.state.sources[0].targetIds).toEqual([shopId]);
    });
    await expect(withPriceCollectionStore(dir, async () => {})).resolves.toBeUndefined();
  });
  it("중복/부정확한 상태 구조를 거절한다", () => {
    expect(() => parsePriceCollectionState({ version: 1, sources: [], posts: [{ url: "https://evil.example", targetIds: [], status: "read", attempts: 3 }] })).toThrow();
  });
});

describe("출처별 새 글과 신규 출처 발견", () => {
  it("기존 출처 모드는 추적 작성자의 새 글만 선택한다", async () => {
    const search = vi.fn().mockResolvedValue([candidate(), candidate("https://blog.naver.com/other_author/456")]);
    const result = await discoverPriceSourceQueue({ targets: [target], sources: [{ blogId: "test_author", targetIds: [shopId], tracking: true, note: "검수" }], mode: "sources", canRead: () => true, search, now });
    expect(result.queue.map(q => q.url)).toEqual([item.url]); expect(result.searchCalls).toBe(1);
  });
  it("두 검색 경로가 겹쳐도 검색 호출과 URL을 중복 생성하지 않는다", async () => {
    const search = vi.fn().mockResolvedValue([candidate()]);
    const result = await discoverPriceSourceQueue({ targets: [target], sources: [{ blogId: "test_author", targetIds: [shopId], tracking: true, note: "검수" }], mode: "all", canRead: () => true, search, now });
    expect(search).toHaveBeenCalledTimes(2); expect(result.queue).toHaveLength(1);
  });
  it("기존 글은 검색에서 제외하고 추적 출처가 없으면 호출하지 않는다", async () => {
    const search = vi.fn().mockResolvedValue([candidate()]);
    const base = { targets: [target], sources: [], canRead: () => false, search, now };
    const empty = await discoverPriceSourceQueue({ ...base, mode: "sources" });
    expect(empty.searchCalls).toBe(0);
    const all = await discoverPriceSourceQueue({ ...base, mode: "new" });
    expect(all.queue).toEqual([]); expect(all.processedSkipped).toBe(1);
  });
  it("검색 실패를 정상 0건으로 숨기지 않는다", async () => {
    await expect(discoverPriceSourceQueue({ targets: [target], sources: [], mode: "new", canRead: () => true, search: async () => { throw Error("HTTP 401"); }, now })).rejects.toThrow("401");
  });
  it("지역 순환과 URL/대상/최근성 검증을 적용한다", () => {
    const other = { ...target, region: "신촌" as const, shop: { ...target.shop, id: "10000000-0000-4000-a000-000000000002" } };
    const result = buildPriceSourceQueue([target, other], new Map([[shopId, [candidate(), candidate("https://blog.naver.com/second_author/789")]], [other.shop.id, [candidate("https://blog.naver.com/third_author/999")]]]), now);
    expect(result.queue[1].targetIds).toEqual([other.shop.id]);
    expect(parsePriceSourceQueue(result.queue)).toHaveLength(3);
    expect(() => parsePriceSourceQueue([{ ...item, url: "https://evil.example/test_author/123" }])).toThrow();
    expect(() => parsePriceResearchTargets({ version: 1, targets: [target, target] })).toThrow();
    expect(() => parsePriceResearchTargets({ version: 1, targets: [{ ...target, region: "부산" }] })).toThrow();
    expect(buildPriceSourceQueue([target], new Map([[shopId, [{ ...candidate(), publishedDate: "20200101" }]]]), now).queue).toEqual([]);
  });
});

describe("원문 가격 후보와 사진 근거", () => {
  it("구체적인 상품/원화/단위를 찾아도 검수 완료로 만들지 않는다", () => {
    const result = analyzePriceSource(doc, [target], [product], now);
    expect(result.candidates[0]).toMatchObject({ amountsKrw: [5000], status: "needs_review", unit: "per_draw", productCandidates: [{ id: productId, name: product.name }] });
    expect(result.candidates[0].reasons).toContain("manual_review_required");
    expect(result.databaseWrites).toBe(false); expect(result.modelCalls).toBe(0);
    expect(result).not.toHaveProperty("review");
  });
  it("상품 없는 금액·다른 탄수·금액 혼재·단위 부재를 보류한다", () => {
    const changed = { ...doc, text: doc.text.replace("고양이 피규어 2탄은 1회 5,000원", "고양이 피규어 20탄 5,000원 또는 8,000원") };
    const result = analyzePriceSource(changed, [target], [product], now);
    expect(result.candidates[0].productCandidates).toEqual([]);
    expect(result.candidates[0].reasons).toEqual(expect.arrayContaining(["product_missing_or_ambiguous", "multiple_prices_in_line", "per_draw_unit_missing"]));
  });
  it("시리즈 메타가 없는 상품도 검수 별칭으로 후보를 찾으며 바뀐 시점을 만들지 않는다", () => {
    const aliases = [{ productId, alias: "고양이 피규어 2탄", reviewer: "검수자", reviewedAt: "2026-11-28T03:00:00Z", note: "사진과 정식명 대조" }];
    const catalog = withReviewedPriceAliases([{ ...product, name: "일본어 정식 상품명", seriesNames: [] }], aliases, now);
    expect(analyzePriceSource(doc, [target], catalog, now).candidates[0].productCandidates).toHaveLength(1);
    expect(() => withReviewedPriceAliases([product], [{ ...aliases[0], reviewer: "" }], now)).toThrow();
    const noDate = { ...doc, text: doc.text.replace("2026년 11월 28일 방문 기록입니다.", "최근 방문 기록입니다.") };
    const result = analyzePriceSource(noDate, [target], catalog, now);
    expect(result.candidates[0].reasons).toContain("observation_date_missing");
    expect(result).not.toHaveProperty("observedAt");
  });
  it("사진 참조는 본문과 허용된 HTTPS 호스트만 수집한다", () => {
    const image = '<img class="se-image-resource" src="https://mblogthumb-phinf.pstatic.net/blur.jpg" data-lazy-src="https://mblogthumb-phinf.pstatic.net/full.jpg">';
    const evil = ['http://mblogthumb-phinf.pstatic.net/a.jpg', 'https://evil.example/a.jpg', 'https://user:pass@mblogthumb-phinf.pstatic.net/a.jpg', 'https://mblogthumb-phinf.pstatic.net:999/a.jpg'];
    expect(naverArticleImages(image + image + evil.map(url => `<img class="se-image-resource" src="${url}">`).join(""))).toEqual(["https://mblogthumb-phinf.pstatic.net/full.jpg"]);
    const html = `<meta property="og:title" content="가격 후기"><meta property="article:published_time" content="2026-11-28T11:00:00+09:00">${image.replace('full.jpg','outside.jpg')}<div class="se-main-container"><p>${doc.text}</p>${image}</div>`;
    expect(parseNaverArticle(item.url, html).images).toEqual(["https://mblogthumb-phinf.pstatic.net/full.jpg"]);
  });
});
