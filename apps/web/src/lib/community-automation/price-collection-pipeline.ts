import { createHash, randomUUID } from "node:crypto";
import type { PriceCollectionStore } from "./price-collection-store";
import type { PriceResearchTarget } from "./price-source-collection";
import { discoverPriceSourceQueue } from "./price-source-collection";
import { discoverPlacePriceQueue, parsePlaceReviewSnapshot } from "./place-price-discovery";
import { analyzePriceSource } from "./price-source-analysis";
import { parsePriceCatalogSnapshot, type PriceCatalogSnapshot } from "./price-catalog-snapshot";
import { PriceDatabaseReadError } from "./price-catalog-reader";
import { addressMatches } from "./research";
import type { BlogCandidate } from "./discovery";
import { BlogDiscoveryError } from "./discovery";
import type { SourceDocument } from "./source-reader";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const SAFE_CODES = new Set(["pipeline_options_invalid", "pipeline_project_mismatch", "pipeline_analysis_invalid", "review_queue_invalid", "review_queue_limit_exceeded", "search_request_limit_exceeded", "stored_document_missing", "search_http_401", "search_http_403"]);
interface ReviewItem { id: string; kind: "price" | "source"; projectRef: string; sourceUrl: string; status: "needs_review" | "approved" | "rejected"; createdAt: string; analysisFile: string; payload: unknown }
interface PipelineAnalysis { sourceUrl: string; pipelineRunId: string; sourceProjectRef: string; candidates: unknown[]; sourceIssues: string[] }
export interface PricePipelineDatabase {
  projectRef: string;
  refreshCatalog(): Promise<PriceCatalogSnapshot>;
  resolveTargets(targets: PriceResearchTarget[]): Promise<{ targets: PriceResearchTarget[]; excluded: { shopId: string; reason: string }[] }>;
}
export interface PricePipelineSummary {
  version: 1; runId: string; projectRef: string; startedAt: string; finishedAt?: string;
  status: "running" | "completed" | "partial" | "failed"; stage: string; discoveryKind?: string;
  catalogCapturedAt?: string; taxonomyCapturedAt?: string; catalogFingerprint?: string;
  catalogProducts: number; searchCalls: number; discovered: number; processedSkipped: number;
  read: number; failedReads: number; analyzed: number; heldSources: number; priceCandidates: number; productLinked: number; queueAdded: number;
  reads: { url: string; status: string }[]; failures: { stage: string; reason: string; query?: string }[];
  databaseWrites: false; modelCalls: 0;
}
function parseReviewQueue(value: unknown): ReviewItem[] {
  if (value === undefined) return [];
  const s = value as { version?: unknown; items?: ReviewItem[] } | null;
  if (!s || s.version !== 1 || !Array.isArray(s.items) || s.items.length > 100_000 || new Set(s.items.map(i => i?.id)).size !== s.items.length
    || s.items.some(i => !i || !/^[a-f0-9]{64}$/.test(i.id) || !["price", "source"].includes(i.kind) || !/^[a-z0-9]{20}$/.test(i.projectRef)
      || !/^https:\/\/blog\.naver\.com\/[\w-]{2,64}\/\d+$/.test(i.sourceUrl) || !["needs_review", "approved", "rejected"].includes(i.status)
      || !Number.isFinite(Date.parse(i.createdAt)) || !/^[a-f0-9]{64}\.analysis\.json$/.test(i.analysisFile))) throw new Error("review_queue_invalid");
  return s.items;
}
function verifiedTargets(document: SourceDocument, targets: PriceResearchTarget[]) {
  return targets.filter(t => document.places?.some(p => (!t.naverPlaceId || t.naverPlaceId === p.placeId)
    && [t.shop.name, ...t.aliases].some(n => key(n) === key(p.name)) && addressMatches(p.address, t.shop.address)));
}

/** 자동 실행의 단일 진입점. 원문/분류를 검수 완료나 운영 등록으로 승격하지 않는다. */
export async function runPriceCollectionPipeline(options: {
  store: PriceCollectionStore; targets: PriceResearchTarget[]; database: PricePipelineDatabase;
  mode?: "verified-search" | "place"; placeReviews?: unknown; limit?: number;
  search(query: string, sort: "sim" | "date"): Promise<BlogCandidate[]>;
  read(url: string): Promise<SourceDocument>;
  progress?: (summary: PricePipelineSummary) => void;
  wait?: (ms: number) => Promise<void>;
}) {
  const { store, database } = options, limit = options.limit ?? 20, mode = options.mode ?? "verified-search";
  if (!Number.isInteger(limit) || limit < 1 || limit > 20 || !/^[a-z0-9]{20}$/.test(database.projectRef)) throw new Error("pipeline_options_invalid");
  const summary: PricePipelineSummary = { version: 1, runId: randomUUID(), projectRef: database.projectRef, startedAt: new Date().toISOString(), status: "running", stage: "initialize",
    catalogProducts: 0, searchCalls: 0, discovered: 0, processedSkipped: 0, read: 0, failedReads: 0, analyzed: 0, heldSources: 0, priceCandidates: 0, productLinked: 0, queueAdded: 0,
    reads: [], failures: [], databaseWrites: false, modelCalls: 0 };
  const runFile = `run-${summary.runId}.json`;
  const checkpoint = async (stage: string) => { summary.stage = stage; await store.saveJson(runFile, summary); options.progress?.(structuredClone(summary)); };
  try {
    await checkpoint("initialize");
    const binding = await store.readJson("pipeline-project.json") as { projectRef?: unknown } | undefined;
    if (binding && binding.projectRef !== database.projectRef) throw new Error("pipeline_project_mismatch");
    if (!binding) await store.saveJson("pipeline-project.json", { projectRef: database.projectRef });
    const reviews = parseReviewQueue(await store.readJson("review-queue.json"));
    const reviewIds = new Set(reviews.map(i => i.id));
    const syncReviews = async (url?: string) => {
      const before = reviews.length;
      for (const post of store.state.posts.filter(p => p.status === "analyzed" && (!url || p.url === url))) {
        const file = `${hash(post.url)}.analysis.json`, a = await store.readJson(file) as PipelineAnalysis | undefined;
        if (!a?.pipelineRunId || a.sourceProjectRef !== database.projectRef) continue;
        if (a.sourceUrl !== post.url || !Array.isArray(a.candidates) || !Array.isArray(a.sourceIssues)) throw new Error("pipeline_analysis_invalid");
        const items = a.candidates.length ? a.candidates.map(c => ({ kind: "price" as const, payload: c })) : a.sourceIssues.length ? [{ kind: "source" as const, payload: { reasons: a.sourceIssues } }] : [];
        for (const item of items) {
          const candidate = item.payload as { shopId?: string; priceQuote?: string; amountsKrw?: number[]; section?: { start?: number } };
          const id = hash(JSON.stringify([database.projectRef, post.url, item.kind, candidate.shopId ?? null, candidate.section?.start ?? null, candidate.priceQuote ?? null, candidate.amountsKrw ?? null]));
          if (reviewIds.has(id)) continue;
          if (reviews.length >= 100_000) throw new Error("review_queue_limit_exceeded");
          reviews.push({ id, kind: item.kind, projectRef: database.projectRef, sourceUrl: post.url, status: "needs_review", createdAt: new Date().toISOString(), analysisFile: file, payload: item.payload }); reviewIds.add(id);
        }
      }
      if (reviews.length !== before) { await store.saveJson("review-queue.json", { version: 1, items: reviews }); summary.queueAdded += reviews.length - before; }
    };
    // 상태가 analyzed로 저장된 직후 대기열 기록 전에 중단된 경우를 네트워크 없이 복구한다.
    await syncReviews();
    await checkpoint("catalog");
    const catalog = parsePriceCatalogSnapshot(await database.refreshCatalog());
    summary.catalogProducts = catalog.total;
    summary.catalogCapturedAt = catalog.capturedAt; summary.taxonomyCapturedAt = catalog.taxonomy.capturedAt; summary.catalogFingerprint = hash(JSON.stringify(catalog));
    await store.saveJson("catalog-snapshot.json", catalog);
    await checkpoint("targets");
    const resolved = await database.resolveTargets(options.targets), targets = resolved.targets;
    await store.saveJson(`targets-${summary.runId}.json`, resolved);
    await checkpoint("discover");
    let discovery;
    if (mode === "place") {
      const snapshot = parsePlaceReviewSnapshot(options.placeReviews, targets);
      discovery = discoverPlacePriceQueue(snapshot, targets, url => store.canRead(url));
      await store.saveJson(`place-reviews-${hash(JSON.stringify(snapshot))}.json`, snapshot);
    } else {
      const search = async (query: string, sort: "sim" | "date") => {
        for (let attempt = 0; attempt < 2; attempt++) {
          if (summary.searchCalls >= 40) throw new Error("search_request_limit_exceeded");
          summary.searchCalls++;
          try { return await options.search(query, sort); }
          catch (error) {
            const reason = error instanceof BlogDiscoveryError ? `search_http_${error.status}` : error instanceof TypeError ? "search_network_failed" : "search_response_failed";
            if (error instanceof BlogDiscoveryError && [401, 403].includes(error.status)) throw new Error(reason);
            const transient = error instanceof BlogDiscoveryError ? error.status === 429 || error.status >= 500 : error instanceof TypeError || (error instanceof Error && /Timeout|Abort/.test(error.name));
            if (attempt === 0 && transient) { await (options.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms))))(error instanceof BlogDiscoveryError ? error.retryAfterMs : 1000); continue; }
            summary.failures.push({ stage: "discover", reason, query }); return [];
          }
        }
        return [];
      };
      const result = await discoverPriceSourceQueue({ targets, sources: store.state.sources, mode: "all", canRead: url => store.canRead(url), search, now: new Date(),
        onSearch: async (query, sort, candidates, calls) => { await store.saveJson("search-checkpoint.json", { runId: summary.runId, query, sort, candidates, calls, requests: summary.searchCalls }); } });
      discovery = { ...result, uniqueSearchQueries: result.searchCalls, searchCalls: summary.searchCalls, discoveryKind: "keyword_search_verified_embedded_map" };
    }
    summary.discoveryKind = discovery.discoveryKind; summary.searchCalls = discovery.searchCalls; summary.discovered = discovery.queue.length; summary.processedSkipped = discovery.processedSkipped;
    const discoveryOutput = { version: 1, generatedAt: new Date().toISOString(), targets, mode, pipelineRunId: summary.runId, ...discovery };
    await store.saveJson(`discovery-${summary.runId}.json`, discoveryOutput);
    await store.saveJson("discovery.json", discoveryOutput);
    await checkpoint("read");
    for (const item of discovery.queue.slice(0, limit)) {
      const result = await store.consume(item, options.read);
      summary.reads.push({ url: result.url, status: result.status });
      if (result.status === "read") summary.read++;
      else if (result.status === "failed") { summary.failedReads++; summary.failures.push({ stage: "read", reason: result.reason }); }
      await checkpoint("read");
    }
    await checkpoint("analyze");
    for (const post of store.state.posts.filter(p => p.status === "read" && p.targetIds.some(id => targets.some(t => t.shop.id === id))).slice(0, 20)) {
      const document = await store.readDocument(post.url);
      if (!document) throw new Error("stored_document_missing");
      const matched = verifiedTargets(document, targets);
      const metadata = { pipelineRunId: summary.runId, sourceProjectRef: database.projectRef };
      if (!matched.length) {
        await store.saveAnalysis(post.url, { version: 1, ...metadata, sourceUrl: post.url, bodySha256: hash(document.text), candidates: [], sourceIssues: ["shop_map_connection_missing_or_mismatched"], status: "needs_review", databaseWrites: false, modelCalls: 0 });
        summary.heldSources++;
      } else {
        const analysis = analyzePriceSource(document, matched, catalog.products);
        post.targetIds = [...new Set([...post.targetIds, ...matched.map(t => t.shop.id)])];
        await store.saveAnalysis(post.url, { ...analysis, ...metadata });
        summary.priceCandidates += analysis.candidates.length;
        summary.productLinked += analysis.candidates.filter(c => c.productCandidates.length === 1 && !["series_only", "taxonomy_conflict", "none"].includes(c.productMatchBasis)).length;
        const blogId = new URL(post.url).pathname.split("/")[1], source = store.state.sources.find(s => s.blogId === blogId);
        if (source && !source.tracking && analysis.candidates.some(c => c.productCandidates.length === 1)) {
          source.targetIds = [...new Set([...source.targetIds, ...matched.map(t => t.shop.id)])];
          await store.track(blogId, matched.map(t => t.shop.id), "자동 수집: 본문 지도 연결 및 상품 후보 확인. 검수 승인과 별개.");
        }
      }
      summary.analyzed++; await syncReviews(post.url); await checkpoint("analyze");
    }
    summary.status = summary.failures.length ? "partial" : "completed";
    summary.finishedAt = new Date().toISOString(); await checkpoint("complete");
  } catch (error) {
    summary.status = "failed"; summary.finishedAt = new Date().toISOString();
    const safe = error instanceof PriceDatabaseReadError ? error.message : error instanceof Error && SAFE_CODES.has(error.message) ? error.message : "pipeline_stage_failed";
    summary.failures.push({ stage: summary.stage, reason: safe }); await store.saveJson(runFile, summary);
  }
  await store.saveJson("run-latest.json", summary);
  return summary;
}
