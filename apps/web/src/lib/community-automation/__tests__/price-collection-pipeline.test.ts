// @vitest-environment node
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { withPriceCollectionStore } from "../price-collection-store";
import { runPriceCollectionPipeline } from "../price-collection-pipeline";
import { buildPriceCatalogSnapshot } from "../price-catalog-snapshot";
import { PriceDatabaseReadError } from "../price-catalog-reader";
import { analyzePriceSource } from "../price-source-analysis";
import { BlogDiscoveryError } from "../discovery";

const projectRef = "abcdefghijklmnopqrst", id = (n: number) => `10000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const target = { region: "홍대" as const, naverPlaceId: "123456789", shop: { id: id(1), name: "테스트샵 홍대점", address: "서울 마포구 양화로 188" }, aliases: [], query: "테스트샵 홍대" };
const url = "https://blog.naver.com/test_author/123";
function fixture() {
  const capturedAt = new Date(Date.now() - 1000).toISOString(), publishedAt = new Date(Date.now() - 86_400_000).toISOString();
  const term = (n: number, name: string, role: string) => ({ id: id(n), name_ko: name, name_ja: null, name_en: null, kind: "manga", status: "active", merged_into_id: null, category_type: "line", relation_type: role, confidence: 1, source: "canonical", aliases: [] });
  const catalog = buildPriceCatalogSnapshot({ version: 1, source: "supabase_active_products", capturedAt, taxonomyCapturedAt: capturedAt, total: 1, rows: [{ id: id(2), name: "시리즈A 라인A", name_ko: "시리즈A 라인A", name_ja: null, status: "active", jan_code: null, taxonomy: { series: [term(3, "시리즈A", "primary")], lines: [term(4, "라인A", "line")] } }] });
  const text = `${target.shop.name}\n${target.shop.address}\n구매)\n시리즈A 라인A (5,000)\n다양한 캡슐토이 상품과 기계를 구경했습니다. 구매한 상품의 구성과 매장에 게시된 안내를 확인한 후기입니다.`;
  const document = { url, title: "테스트샵 홍대점 방문", text, publishedAt, collectedAt: capturedAt, places: [{ placeId: target.naverPlaceId, name: target.shop.name, address: target.shop.address }] };
  const candidate = { url, title: document.title, snippet: `${target.shop.name} ${target.shop.address}`, authorUrl: "https://blog.naver.com/test_author", publishedDate: new Date(Date.parse(publishedAt) + 9 * 3_600_000).toISOString().slice(0, 10).replaceAll("-", ""), collectedAt: capturedAt, reviewed: false as const };
  const database = { projectRef, refreshCatalog: vi.fn().mockResolvedValue(catalog), resolveTargets: vi.fn().mockResolvedValue({ targets: [target], excluded: [] }) };
  return { catalog, document, candidate, database, search: vi.fn().mockResolvedValue([candidate]), read: vi.fn().mockResolvedValue(document) };
}
const temp = () => mkdtemp(join(tmpdir(), "gacha-price-run-"));

it("새 글 경로에서 최신 분류→발견→지도 확인→상품 후보→검수 대기열을 연결하고 재실행은 원문/승인을 반복하지 않는다", async () => {
  const f = fixture(), dir = await temp();
  await withPriceCollectionStore(dir, async store => {
    const first = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(first).toMatchObject({ status: "completed", catalogProducts: 1, read: 1, analyzed: 1, priceCandidates: 1, productLinked: 1, queueAdded: 1, modelCalls: 0, databaseWrites: false });
    const queue = await store.readJson("review-queue.json") as { version: number; items: { status: string; payload: { productMatchBasis: string } }[] };
    expect(queue.items[0].payload.productMatchBasis).toBe("taxonomy_series_line");
    expect(store.state.sources[0].tracking).toBe(true);
    queue.items[0].status = "rejected"; await store.saveJson("review-queue.json", queue);
    const again = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(again).toMatchObject({ status: "completed", read: 0, analyzed: 0, processedSkipped: 1, queueAdded: 0 });
    expect(await store.readJson("review-queue.json")).toEqual(queue);
  });
  expect(f.read).toHaveBeenCalledTimes(1); expect(f.database.refreshCatalog).toHaveBeenCalledTimes(2);
});
it("단순 매장 언급과 다른 지도 지점은 상품 분석/승인으로 넘기지 않는다", async () => {
  const f = fixture(); f.read.mockResolvedValue({ ...f.document, places: [{ ...f.document.places[0], address: "서울 마포구 양화로 186" }] });
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(s).toMatchObject({ status: "completed", heldSources: 1, priceCandidates: 0, productLinked: 0, queueAdded: 1 });
    const q = await store.readJson("review-queue.json") as { items: { kind: string; status: string }[] };
    expect(q.items[0]).toMatchObject({ kind: "source", status: "needs_review" });
    expect(store.state.sources[0].tracking).toBe(false);
  });
});
it("일부 원문 실패는 partial로 기록하고 성공한 다른 원문의 후보는 보존한다", async () => {
  const f = fixture(), second = "https://blog.naver.com/test_author/456";
  f.search.mockResolvedValue([f.candidate, { ...f.candidate, url: second }]);
  f.read.mockImplementation(async u => { if (u === url) throw Error("fetch failed private-detail"); return { ...f.document, url: second }; });
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(s).toMatchObject({ status: "partial", read: 1, failedReads: 1, analyzed: 1, priceCandidates: 1 });
    expect(s.failures).toEqual([{ stage: "read", reason: "document_network_failed" }]);
    expect(store.state.posts.map(p => p.status).sort()).toEqual(["analyzed", "failed"]);
  });
});
it("카탈로그 갱신 실패 시 이전 스냅샷으로 진행하지 않고 검색/원문 요청 전에 중단한다", async () => {
  const f = fixture(); f.database.refreshCatalog.mockRejectedValue(new PriceDatabaseReadError("catalog_manifest_read_failed"));
  await withPriceCollectionStore(await temp(), async store => {
    await store.saveJson("catalog-snapshot.json", { old: true });
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(s.status).toBe("failed"); expect(s.failures).toContainEqual({ stage: "catalog", reason: "catalog_manifest_read_failed" });
    expect(await store.readJson("catalog-snapshot.json")).toEqual({ old: true });
    expect(f.search).not.toHaveBeenCalled(); expect(f.read).not.toHaveBeenCalled();
  });
});
it("분석 저장 뒤 대기열 저장 전에 중단된 실행을 재수집 없이 복구한다", async () => {
  const f = fixture();
  await withPriceCollectionStore(await temp(), async store => {
    await store.consume({ url, targetIds: [target.shop.id] }, async () => f.document);
    await store.saveAnalysis(url, { ...analyzePriceSource(f.document, [target], f.catalog.products), pipelineRunId: "interrupted", sourceProjectRef: projectRef });
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(s).toMatchObject({ status: "completed", queueAdded: 1, read: 0, analyzed: 0 }); expect(f.read).not.toHaveBeenCalled();
  });
});
it("손상된 대기열과 다른 프로젝트를 빈 상태로 초기화하지 않는다", async () => {
  const f = fixture();
  await withPriceCollectionStore(await temp(), async store => {
    await store.saveJson("review-queue.json", { version: 1, items: [{ invalid: true }] });
    const result = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(result.failures).toContainEqual({ stage: "initialize", reason: "review_queue_invalid" }); expect(f.database.refreshCatalog).not.toHaveBeenCalled();
    await store.saveJson("review-queue.json", { version: 1, items: [] });
    const other = await runPriceCollectionPipeline({ ...f, database: { ...f.database, projectRef: "zzzzzzzzzzzzzzzzzzzz" }, targets: [target], store });
    expect(other.failures[0].reason).toBe("pipeline_project_mismatch");
  });
});
it("플레이스 목록 입력 모드도 동일한 새 글 분석/분류 매칭 경로로 연결한다", async () => {
  const f = fixture();
  const placeReviews = { version: 1, capturedAt: new Date(Date.now() - 1000).toISOString(), places: [{ shopId: target.shop.id, placeId: target.naverPlaceId,
    placeName: target.shop.name, placeAddress: target.shop.address, sourceUrl: `https://m.place.naver.com/place/${target.naverPlaceId}/review/ugc`, reviews: [f.candidate] }] };
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store, mode: "place", placeReviews });
    expect(s).toMatchObject({ status: "completed", discoveryKind: "place_review_list_import", searchCalls: 0, productLinked: 1 });
    expect(f.search).not.toHaveBeenCalled();
  });
});
it("일시적 검색 오류는 한 번만 재시도하고 실제 호출 수에 포함한다", async () => {
  const f = fixture(); f.search.mockRejectedValueOnce(new BlogDiscoveryError(503));
  const wait = vi.fn().mockResolvedValue(undefined);
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store, wait });
    expect(s).toMatchObject({ status: "completed", searchCalls: 3, productLinked: 1 }); expect(wait).toHaveBeenCalledTimes(1);
  });
});
it("끝내 실패한 일부 검색은 partial로 남기고 다른 검색 결과의 수집은 계속한다", async () => {
  const f = fixture(); f.search.mockRejectedValueOnce(new BlogDiscoveryError(500)).mockRejectedValueOnce(new BlogDiscoveryError(500));
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store, wait: async () => {} });
    expect(s).toMatchObject({ status: "partial", searchCalls: 3, productLinked: 1 });
    expect(s.failures).toContainEqual({ stage: "discover", reason: "search_http_500", query: target.query });
  });
});
it("검색 인증 실패는 즉시 중단하고 임의 원시 오류 문자열은 감사 로그에 쓰지 않는다", async () => {
  const f = fixture(); f.search.mockRejectedValue(new BlogDiscoveryError(401));
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...f, targets: [target], store });
    expect(s.status).toBe("failed"); expect(s.failures[0].reason).toBe("search_http_401"); expect(f.search).toHaveBeenCalledTimes(1); expect(f.read).not.toHaveBeenCalled();
  });
  const secret = fixture(); secret.database.resolveTargets.mockRejectedValue(new Error("sk_private_secret"));
  await withPriceCollectionStore(await temp(), async store => {
    const s = await runPriceCollectionPipeline({ ...secret, targets: [target], store });
    expect(JSON.stringify(s)).not.toContain("sk_private_secret"); expect(s.failures[0].reason).toBe("pipeline_stage_failed");
  });
});
