import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { discoverPlacePriceQueue, parsePlaceReviewSnapshot, PlaceReviewInputError } from "../src/lib/community-automation/place-price-discovery";
import { discoverBlogs, getNaverCredentials } from "../src/lib/community-automation/discovery";
import { discoverPriceSourceQueue, parsePriceResearchTargets, parsePriceSourceQueue } from "../src/lib/community-automation/price-source-collection";
import { withPriceCollectionStore } from "../src/lib/community-automation/price-collection-store";
import { analyzePriceSource, withReviewedPriceAliases } from "../src/lib/community-automation/price-source-analysis";
import { buildPriceCatalogSnapshot, parsePriceCatalogSnapshot, PriceCatalogInputError } from "../src/lib/community-automation/price-catalog-snapshot";
import { prepareExternalPriceRegistrations, type ReviewedExternalPrice } from "../src/lib/community-automation/external-price-registration";
import { createNaverReader } from "../src/lib/community-automation/source-reader";
import { createPriceImageModel, reviewPriceImage } from "../src/lib/community-automation/price-image-analysis";
import { getResearchModelName } from "../src/lib/community-automation/research-model";
import { createPriceDatabaseReader, PriceDatabaseReadError } from "../src/lib/community-automation/price-catalog-reader";
import { runPriceCollectionPipeline } from "../src/lib/community-automation/price-collection-pipeline";
import { AUTO_PRICE_DEV_REF, applyDevAutoPrices, createDevAutoPriceExecutor, prepareDevAutoPrices } from "../src/lib/community-automation/dev-price-registration";

const HELP = `가격 수집기 — --apply-dev yes 또는 run --register-dev yes만 개발 가격 쓰기. vision만 유료 모델 호출
모든 명령은 같은 고정 비공개 --output 디렉터리를 사용합니다.
run --input 대상.json --output 디렉터리 --project-ref DB프로젝트ref [--limit 20] [--mode verified-search|place] [--place-reviews 목록.json] [--register-dev yes]
discover --input 대상.json --output 디렉터리 --place-reviews 플레이스리뷰목록.json [--mode place]
discover --input 대상.json --output 디렉터리 --mode all|new|sources (명시적 보조 검색)
read --output 디렉터리 [--offset 0] [--limit 20]
analyze --output 디렉터리 --catalog 활성상품.json [--aliases 검수별칭.json] [--limit 20]
catalog --input 최신전체DB내보내기.json --output 디렉터리
reanalyze --source-url 저장원문URL --catalog 최신카탈로그스냅샷.json --output 디렉터리
sources --output 디렉터리
track --output 디렉터리 --source-id 작성자ID --target-ids 매장ID,매장ID --note 추적사유
prepare --output 디렉터리 --input 수동검수.json --catalog 활성상품.json --snapshot 매장현황.json [--aliases 검수별칭.json]
register-dev --output 디렉터리 --input 대상.json --catalog 활성상품.json --snapshot 개발매장현황.json --project-ref ${AUTO_PRICE_DEV_REF} [--apply-dev yes]
vision --output 디렉터리 --source-url 원문URL --image-index 0 --catalog 활성상품.json [--model 기존모델] [--max-calls 1]
vision 사진 번호는 저장된 document.images의 0부터 시작하는 번호이며, 한 실행 최대 3장입니다.
기본 place 모드는 확인한 플레이스 ID/매장에 연결된 목록 입력만 사용합니다. 목록 자동 다운로드는 지원하지 않습니다.
all/new/sources 보조 검색은 플레이스 연결을 보장하지 않습니다.
처리 완료 글은 캐시 만료/재검색에도 다시 요청하지 않습니다. 최초 수집 실패만 누적 2회 시도합니다.
prepare는 검수 입력을 검증해 로컬 등록 후보만 만듭니다. 실제 등록/예약/환경 설정을 변경하지 않습니다.`;

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help") { console.log(HELP); return; }
  if (!["discover", "read", "analyze", "sources", "track", "prepare", "vision", "catalog", "reanalyze", "run", "register-dev"].includes(command)) throw new Error("지원하지 않는 명령입니다.");
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const [key, value] = args.slice(i, i + 2);
    if (!["--input", "--output", "--offset", "--limit", "--mode", "--catalog", "--aliases", "--source-id", "--target-ids", "--note", "--snapshot", "--source-url", "--image-index", "--model", "--max-calls", "--place-reviews", "--project-ref", "--apply-dev", "--register-dev"].includes(key) || !value || value.startsWith("--") || options.has(key)) throw new Error("명령 인자를 확인하세요.");
    options.set(key, value);
  }
  const required = (name: string) => { const value = options.get(name); if (!value) throw new Error(`${name} 인자가 필요합니다.`); return value; };
  const json = async (name: string) => JSON.parse(await readFile(required(name), "utf8"));
  const limit = Number(options.get("--limit") ?? 20);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error("limit은 1~20입니다.");
  await withPriceCollectionStore(required("--output"), async store => {
    if (command === "run") {
      if (options.has("--register-dev") && (options.get("--register-dev") !== "yes" || required("--project-ref") !== AUTO_PRICE_DEV_REF)) throw new Error("자동 등록은 개발 프로젝트의 --register-dev yes만 지원합니다.");
      const database = createPriceDatabaseReader(required("--project-ref"));
      const inputTargets = parsePriceResearchTargets(await json("--input"));
      const mode = options.get("--mode") ?? "verified-search";
      if (!["verified-search", "place"].includes(mode) || (mode === "place") !== options.has("--place-reviews")) throw new PlaceReviewInputError("run은 verified-search 또는 --place-reviews가 있는 place 모드로 실행하세요.");
      const credentials = mode === "verified-search" ? getNaverCredentials() : undefined;
      const result = await runPriceCollectionPipeline({ store, targets: inputTargets,
        database, limit, mode: mode as "verified-search" | "place",
        placeReviews: options.has("--place-reviews") ? await json("--place-reviews") : undefined,
        read: createNaverReader(), search: (query, sort) => { if (!credentials) throw new Error("search_credentials_missing"); return discoverBlogs(query, credentials, fetch, sort); },
        progress: s => console.log(JSON.stringify({ stage: s.stage, runId: s.runId, catalogProducts: s.catalogProducts, searchCalls: s.searchCalls, read: s.read, analyzed: s.analyzed })),
      });
      console.log(JSON.stringify({ ...result, stage: "run_complete" }));
      if (result.status !== "completed") process.exitCode = 1;
      else if (options.has("--register-dev")) {
        const snapshot = await database.registrationSnapshot();
        const targets = (await database.resolveTargets(inputTargets)).targets;
        const catalog = parsePriceCatalogSnapshot(await store.readJson("catalog-snapshot.json")).products;
        const documents = [];
        for (const post of store.state.posts.filter(p => p.status === "analyzed" && p.targetIds.some(id => targets.some(t => t.shop.id === id))).slice(0, 100)) {
          const doc = await store.readDocument(post.url);
          if (!doc) throw new Error("자동 등록 원문이 없습니다.");
          documents.push(doc);
        }
        const batch = prepareDevAutoPrices(documents, targets, { catalog, shops: snapshot.shops, existing: snapshot.existing, now: new Date() });
        const auditFile = `auto-price-${batch.batchId}.json`;
        const results = await applyDevAutoPrices(batch, { ...createDevAutoPriceExecutor(AUTO_PRICE_DEV_REF), saveAudit: value => store.saveJson(auditFile, value) });
        console.log(JSON.stringify({ stage: "auto_price_dev_completed", eligible: batch.rows.length, inserted: results.filter(r => r.status === "inserted").length, skipped: results.filter(r => r.status === "skipped").length, auditFile }));
      }
      return;
    }
    if (command === "catalog") {
      const snapshot = buildPriceCatalogSnapshot(await json("--input"));
      await store.saveJson("catalog-snapshot.json", snapshot);
      console.log(JSON.stringify({ stage: "catalog", total: snapshot.total, capturedAt: snapshot.capturedAt, coverage: snapshot.coverage, taxonomy: snapshot.taxonomy, databaseWrites: false })); return;
    }
    const readCatalog = async () => parsePriceCatalogSnapshot(await json("--catalog")).products;
    if (command === "vision") {
      const url = required("--source-url");
      if (!store.state.posts.some(p => p.url === url && p.status !== "failed")) throw new Error("저장된 원문만 사진 판독할 수 있습니다.");
      const document = await store.readDocument(url);
      if (!document || Date.parse(document.publishedAt) < Date.now() - 14 * 86_400_000 || Date.parse(document.publishedAt) > Date.now()) throw new Error("최근 14일의 저장 원문이 필요합니다. 본문을 다시 요청하지 않습니다.");
      const indices = required("--image-index").split(",").map(Number);
      const maxCalls = Number(options.get("--max-calls") ?? 1);
      if (!Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > 3 || !indices.length || indices.length > maxCalls || new Set(indices).size !== indices.length
        || indices.some(i => !Number.isInteger(i) || i < 0 || !document.images?.[i])) throw new Error("사진 번호/호출 상한을 확인하세요.");
      let catalog = await readCatalog();
      if (options.has("--aliases")) catalog = withReviewedPriceAliases(catalog, await json("--aliases"));
      const model = getResearchModelName(process.env, options.get("--model"));
      const analyze = createPriceImageModel(model);
      let modelCalls = 0, candidates = 0;
      for (const index of indices) {
        const result = await reviewPriceImage({ store, document, imageUrl: document.images![index], catalog, model, analyze });
        modelCalls += result.modelCalls;
        if (result.status === "complete") candidates += result.candidates.length;
        console.log(JSON.stringify({ stage: "vision", index, status: result.status, modelCalls: result.modelCalls, ...(result.status === "complete" ? { candidates: result.candidates.length, usage: result.usage } : { reason: result.reason }) }));
      }
      await store.saveJson("vision-summary.json", { sourceUrl: url, modelCalls, candidates, databaseWrites: false }); return;
    }
    if (command === "sources") { console.log(JSON.stringify(store.state.sources, null, 2)); return; }
    if (command === "track") {
      await store.track(required("--source-id"), required("--target-ids").split(","), required("--note"));
      console.log("추적 출처를 저장했습니다. 게시물 검수 승인과는 별개입니다."); return;
    }
    if (command === "discover") {
      const targets = parsePriceResearchTargets(await json("--input"));
      const mode = options.get("--mode") ?? "place";
      if (mode === "place") {
        if (!options.has("--place-reviews")) throw new PlaceReviewInputError("기본 place 모드는 --place-reviews 목록 입력이 필요합니다. 목록 자동 다운로드는 미지원입니다. 보조 검색은 --mode all/new/sources로 명시하세요.");
        const input = await readFile(required("--place-reviews"), "utf8");
        if (Buffer.byteLength(input, "utf8") > 2_000_000) throw new PlaceReviewInputError("플레이스 리뷰 목록 입력은 최대 2MB입니다.");
        const now = new Date();
        const snapshot = parsePlaceReviewSnapshot(JSON.parse(input), targets, now);
        const result = discoverPlacePriceQueue(snapshot, targets, url => store.canRead(url), now);
        const evidenceFile = `place-reviews-${createHash("sha256").update(JSON.stringify(snapshot)).digest("hex")}.json`;
        // 다음 검색이 discovery.json을 대체해도 목록과 연결 근거는 보존한다.
        await store.saveJson(evidenceFile, snapshot);
        await store.saveJson("discovery.json", { version: 1, generatedAt: now.toISOString(), databaseWrites: false, mode, targets, evidenceFile, ...result });
        console.log(JSON.stringify({ stage: "discovered", discoveryKind: result.discoveryKind, queue: result.queue.length, searchCalls: 0, processedSkipped: result.processedSkipped, missingTargetIds: result.missingTargetIds, evidenceFile })); return;
      }
      if (options.has("--place-reviews")) throw new PlaceReviewInputError("--place-reviews는 place 모드에서만 사용할 수 있습니다. 보조 검색과 혼합하지 않습니다.");
      if (mode !== "all" && mode !== "new" && mode !== "sources") throw new PlaceReviewInputError("mode는 place/all/new/sources입니다.");
      // 추적 출처가 없는 sources 모드는 자격증명/네트워크 호출 없이 정상 0건이다.
      const result = await discoverPriceSourceQueue({ targets, sources: store.state.sources, mode, now: new Date(), canRead: url => store.canRead(url),
        search: (query, sort) => discoverBlogs(query, getNaverCredentials(), fetch, sort),
        onSearch: async (query, sort, candidates, calls) => {
          await store.saveJson("search-checkpoint.json", { query, sort, candidates, calls, savedAt: new Date().toISOString() });
          console.log(JSON.stringify({ stage: "search", calls, results: candidates.length }));
        },
      });
      await store.saveJson("discovery.json", { version: 1, generatedAt: new Date().toISOString(), databaseWrites: false, modelCalls: 0, discoveryKind: "keyword_search", mode, targets, ...result });
      console.log(JSON.stringify({ stage: "discovered", discoveryKind: "keyword_search", queue: result.queue.length, searchCalls: result.searchCalls, processedSkipped: result.processedSkipped, metrics: result.metrics })); return;
    }
    if (command === "register-dev") {
      if (required("--project-ref") !== AUTO_PRICE_DEV_REF || (options.has("--apply-dev") && options.get("--apply-dev") !== "yes")) throw new Error("개발 프로젝트와 --apply-dev yes를 확인하세요.");
      if (options.has("--aliases")) throw new Error("자동 등록은 추가 수동 별칭을 사용하지 않습니다.");
      const catalog = await readCatalog();
      const snapshot = await json("--snapshot");
      if (snapshot?.projectRef !== AUTO_PRICE_DEV_REF || snapshot.version !== 1 || !Array.isArray(snapshot.shops) || snapshot.shops.length > 10_000 || !Array.isArray(snapshot.existing) || snapshot.existing.length > 50_000
        || !Number.isFinite(Date.parse(snapshot.capturedAt)) || Date.parse(snapshot.capturedAt) > Date.now() || Date.parse(snapshot.capturedAt) < Date.now() - 3_600_000
        || snapshot.shops.some((s: { id?: unknown; name?: unknown; address?: unknown; status?: unknown }) => typeof s?.id !== "string" || typeof s.name !== "string" || typeof s.address !== "string" || typeof s.status !== "string")
        || snapshot.existing.some((r: { shopId?: unknown; productId?: unknown }) => typeof r?.shopId !== "string" || typeof r.productId !== "string")) throw new Error("1시간 이내 개발 매장/기존 가격 스냅샷이 필요합니다.");
      const targets = parsePriceResearchTargets(await json("--input"));
      const binding = await store.readJson("pipeline-project.json") as { projectRef?: string } | undefined;
      if (binding && binding.projectRef !== AUTO_PRICE_DEV_REF) throw new Error("수집 저장소의 프로젝트가 개발 환경과 다릅니다.");
      const docs = [];
      for (const post of store.state.posts.filter(p => p.status !== "failed" && p.targetIds.some(id => targets.some(t => t.shop.id === id))).slice(0, 100)) {
        const doc = await store.readDocument(post.url);
        if (!doc) throw new Error("자동 등록 원문이 없습니다.");
        docs.push(doc);
      }
      const batch = prepareDevAutoPrices(docs, targets, { catalog, shops: snapshot.shops, existing: snapshot.existing, now: new Date() });
      const auditFile = `auto-price-${batch.batchId}.json`;
      if (!options.has("--apply-dev")) {
        await store.saveJson(auditFile, { ...batch, status: "dry_run" });
        console.log(JSON.stringify({ stage: "auto_price_dry_run", eligible: batch.rows.length, held: batch.held.length, auditFile, databaseWrites: false })); return;
      }
      const executor = createDevAutoPriceExecutor(AUTO_PRICE_DEV_REF);
      const results = await applyDevAutoPrices(batch, { ...executor, saveAudit: value => store.saveJson(auditFile, value) });
      console.log(JSON.stringify({ stage: "auto_price_dev_completed", inserted: results.filter(r => r.status === "inserted").length, skipped: results.filter(r => r.status === "skipped").length, auditFile })); return;
    }
    if (command === "prepare") {
      const raw = await json("--input");
      if (raw?.version !== 1 || !Array.isArray(raw.reviews) || raw.reviews.length > 100) throw new Error("수동 검수 입력은 version=1, reviews 최대 100개입니다.");
      let catalog = await readCatalog();
      if (options.has("--aliases")) catalog = withReviewedPriceAliases(catalog, await json("--aliases"));
      const snapshot = await json("--snapshot");
      if (snapshot?.version !== 1 || !Array.isArray(snapshot.shops) || snapshot.shops.length > 100 || !Array.isArray(snapshot.existing) || snapshot.existing.length > 50_000
        || typeof snapshot.capturedAt !== "string" || !Number.isFinite(Date.parse(snapshot.capturedAt)) || Date.parse(snapshot.capturedAt) > Date.now() || Date.parse(snapshot.capturedAt) < Date.now() - 86_400_000
        || snapshot.shops.some((s: { id?: unknown; name?: unknown; address?: unknown; status?: unknown; aliases?: unknown }) => typeof s?.id !== "string" || typeof s.name !== "string" || !s.name.trim() || typeof s.address !== "string" || !s.address.trim() || !["active", "inactive"].includes(String(s.status)) || (s.aliases !== undefined && (!Array.isArray(s.aliases) || !s.aliases.every(a => typeof a === "string"))))
        || snapshot.existing.some((s: { shopId?: unknown; productId?: unknown }) => typeof s?.shopId !== "string" || typeof s.productId !== "string")) throw new Error("24시간 이내의 매장/기존 가격 스냅샷을 확인하세요.");
      const candidates: ReviewedExternalPrice[] = [];
      for (const review of raw.reviews) {
        const shop = snapshot.shops.find((s: { id: string }) => s.id === review?.shopId);
        if (!shop || typeof review?.url !== "string" || typeof review.productId !== "string" || !Number.isSafeInteger(review.priceKrw)
          || !review.quotes || !["shop", "address", "product", "price"].every(k => typeof review.quotes[k] === "string")
          || !review.review || !["reviewer", "reviewedAt", "note"].every(k => typeof review.review[k] === "string")
          || typeof review.review.shopConfirmed !== "boolean" || typeof review.review.productAndPriceConfirmed !== "boolean"
          || (review.observation !== undefined && (typeof review.observation?.date !== "string" || typeof review.observation.quote !== "string"))) throw new Error("수동 검수의 매장/가격/근거/검수자를 확인하세요.");
        if (!store.state.posts.some(p => p.url === review.url && p.status !== "failed")) throw new Error("처리 이력에 없는 글은 등록 준비에 사용할 수 없습니다.");
        const document = await store.readDocument(review.url);
        if (!document) throw new Error("저장된 근거가 없습니다. 원문을 자동 재요청하지 않습니다.");
        candidates.push({ document, shopName: shop.name, shopAddress: shop.address, productId: review.productId, priceKrw: review.priceKrw, quotes: review.quotes, review: review.review, ...(review.observation ? { observation: review.observation } : {}) });
      }
      const result = prepareExternalPriceRegistrations(candidates, { catalog, shops: snapshot.shops, existing: snapshot.existing, now: new Date() });
      await store.saveJson("prepared-registrations.json", result);
      console.log(JSON.stringify({ stage: "prepared", registrations: result.registrations.length, held: result.held.length, databaseWrites: false })); return;
    }
    const discovery = await store.readJson("discovery.json") as { targets?: unknown; queue?: unknown } | undefined;
    if (!discovery) throw new Error("먼저 discover를 실행하세요.");
    const targets = parsePriceResearchTargets({ version: 1, targets: discovery.targets });
    if (command === "read") {
      const offset = Number(options.get("--offset") ?? 0);
      if (!Number.isInteger(offset) || offset < 0) throw new Error("offset은 0 이상 정수입니다.");
      const queue = parsePriceSourceQueue(discovery.queue).slice(offset, offset + limit);
      const reader = createNaverReader();
      const results = [];
      for (const item of queue) {
        const result = await store.consume(item, reader); results.push(result);
        console.log(JSON.stringify({ stage: "read", url: result.url, status: result.status,
          ...(result.status === "read" ? { title: result.document.title, images: result.document.images?.length ?? 0, recovered: result.recovered } : { reason: result.reason }) }));
      }
      await store.saveJson(`batch-${offset}.json`, { version: 1, databaseWrites: false, results: results.map(r => ({ url: r.url, status: r.status })) });
      const counts = { read: results.filter(r => r.status === "read").length, skipped: results.filter(r => r.status === "skipped").length, failed: results.filter(r => r.status === "failed").length };
      console.log(JSON.stringify({ stage: "batch_complete", ...counts }));
      if (counts.failed) process.exitCode = 1;
      return;
    }
    let catalog = await readCatalog();
    if (options.has("--aliases")) catalog = withReviewedPriceAliases(catalog, await json("--aliases"));
    if (command === "reanalyze") {
      const url = required("--source-url"), post = store.state.posts.find(p => p.url === url && p.status !== "failed");
      if (!post) throw new Error("처리 이력에 없는 원문입니다.");
      const document = await store.readDocument(url);
      if (!document) throw new Error("저장 원문이 없습니다. 자동 재요청하지 않습니다.");
      const selected = targets.filter(t => post.targetIds.includes(t.shop.id));
      if (!selected.length) throw new Error("원문과 연결된 조사 대상이 없습니다.");
      const analysis = analyzePriceSource(document, selected, catalog);
      const digest = createHash("sha256").update(JSON.stringify([url, analysis.bodySha256, analysis.analysisVersion, catalog])).digest("hex");
      const file = `${digest}.reanalyzed.json`;
      await store.saveJson(file, analysis);
      console.log(JSON.stringify({ stage: "reanalyzed", file, candidates: analysis.candidates.length, shopLinked: analysis.candidates.filter(c => c.shopId).length,
        productLinked: analysis.candidates.filter(c => c.productCandidates.length === 1 && c.productMatchBasis !== "series_only").length, sourceRequests: 0, modelCalls: 0, databaseWrites: false })); return;
    }
    let analyzed = 0, priceCandidates = 0;
    for (const post of store.state.posts.filter(p => p.status === "read").slice(0, limit)) {
      const document = await store.readDocument(post.url);
      if (!document) throw new Error("처리한 글의 저장 근거가 없습니다. 원문을 자동 재요청하지 않습니다.");
      const selectedTargets = targets.filter(t => post.targetIds.includes(t.shop.id));
      if (!selectedTargets.length) continue;
      const analysis = analyzePriceSource(document, selectedTargets, catalog);
      await store.saveAnalysis(post.url, analysis); analyzed++; priceCandidates += analysis.candidates.length;
      console.log(JSON.stringify({ stage: "analyzed", url: post.url, priceCandidates: analysis.candidates.length, productMentions: analysis.productMentions.length, images: analysis.imagesForReview.length }));
    }
    await store.saveJson("analysis-summary.json", { generatedAt: new Date().toISOString(), analyzed, priceCandidates, databaseWrites: false, modelCalls: 0 });
    console.log(JSON.stringify({ stage: "analysis_complete", analyzed, priceCandidates, databaseWrites: false, modelCalls: 0 }));
  });
}

main().catch(error => { console.error(error instanceof PlaceReviewInputError || error instanceof PriceCatalogInputError || error instanceof PriceDatabaseReadError ? error.message : "가격 조사 실패. 입력/권한/연결/처리 이력/실행 잠금을 확인하세요. 저장된 이력은 초기화하지 않습니다. --help로 사용법을 확인하세요."); process.exitCode = 1; });
