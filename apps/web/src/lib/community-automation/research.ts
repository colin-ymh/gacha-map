import { createHash } from "node:crypto";
import { containsProfanity } from "@gacha-map/shared";
import { canonicalSourceUrl, parseResearch, type Evidence, type ResearchInput } from "./planner";
import { rankBlogCandidates, type BlogCandidate } from "./discovery";
import { normalizePublicationDate, type SourceDocument } from "./source-reader";
import { evidenceQuotesValid, type EvidenceReferences } from "./evidence";
import { advertisementStatus, DAY_MS as DAY, PRICE_MAX_DAYS, REVIEW_MAX_DAYS, RESEARCH_POLICY_VERSION } from "./policy";
import { selectPriceProducts, type CatalogProduct } from "./external-prices";

export interface ResearchTarget {
  shop: ResearchInput["shops"][number];
  products: ResearchInput["products"];
  shopAliases?: string[];
  productAliases?: Record<string, string[]>;
  urls?: string[];
}

export interface ResearchRequest {
  version: 1;
  maxDocuments: number;
  targets: ResearchTarget[];
}

export interface Extraction {
  shopNameQuote: string;
  addressQuote: string;
  summary: string | null;
  summaryQuote: string | null;
  sponsored: boolean;
  products: { productId: string; nameQuote: string }[];
  prices: { productId: string; amountKrw: number; quote: string; observedDate: string; dateQuote: string }[];
  evidence?: EvidenceReferences;
}

export interface ModelUsage { phase: string; inputTokens: number; outputTokens: number; cachedInputTokens: number }

export interface ResearchModel {
  name: string;
  extract(document: SourceDocument, target: ResearchTarget): Promise<unknown>;
  verify(document: SourceDocument, target: ResearchTarget, extraction: Extraction): Promise<unknown>;
  usage?: ModelUsage[];
  readonly lastRawExtraction?: unknown;
}

export interface ResearchAudit {
  shopId: string;
  url?: string;
  status: "accepted" | "rejected" | "failed";
  reason: string;
  bodySha256?: string;
  stage?: string;
  code?: string;
  elapsedMs?: number;
  timings?: Record<string, number>;
  rawExtraction?: unknown;
  extraction?: Extraction;
  verification?: unknown;
  fieldIssues?: string[];
}

export interface ResearchResult extends ResearchInput {
  research: {
    model: string;
    startedAt: string;
    finishedAt: string;
    attemptedDocuments: number;
    modelCalls: number;
    audits: ResearchAudit[];
    usage?: ModelUsage[];
  };
}

const FIRST_PERSON = /다녀왔|다녀와|방문했|방문해보|가봤|가보니|뽑았|뽑아봤|구매했|샀어요|샀는데|내돈내산|제가|저는/;

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("조사 객체 형식 오류");
  return value as Record<string, unknown>;
}

function text(value: unknown, max = 300): value is string {
  return typeof value === "string" && value.trim().length >= 2 && value.length <= max;
}

function compact(value: string): string {
  return value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function normalized(value: string): string {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function quoted(body: string, quote: string): boolean {
  return normalized(body).includes(normalized(quote));
}

function aliasMatch(quote: string, names: string[]): boolean {
  return names.some(name => compact(quote).includes(compact(name)));
}

export function parseResearchRequest(value: unknown): ResearchRequest {
  const raw = object(value);
  if (raw.version !== 1 || !Array.isArray(raw.targets) || raw.targets.length < 1 || raw.targets.length > 10) throw new Error("조사 대상은 1~10개입니다.");
  const maxDocuments = raw.maxDocuments ?? 5;
  if (!Number.isInteger(maxDocuments) || Number(maxDocuments) < 1 || Number(maxDocuments) > 10) throw new Error("원문 조사 상한은 1~10개입니다.");
  const shops: ResearchInput["shops"] = [];
  const targets: ResearchTarget[] = [];
  for (const value of raw.targets) {
    const target = object(value);
    const shop = object(target.shop);
    parseResearch({ version: 1, shops: [shop], products: target.products, sources: [] });
    if ((target.products as unknown[]).length > 30) throw new Error("매장당 조사 상품은 최대 30개입니다.");
    shops.push(shop as unknown as ResearchTarget["shop"]);
    if (target.shopAliases !== undefined && (!Array.isArray(target.shopAliases) || target.shopAliases.length > 10 || !target.shopAliases.every(a => text(a, 100)))) throw new Error("매장 별칭 형식 오류");
    const productIds = new Set((target.products as ResearchTarget["products"]).map(p => p.id));
    if (target.productAliases !== undefined) {
      for (const [id, aliases] of Object.entries(object(target.productAliases))) {
        if (!productIds.has(id) || !Array.isArray(aliases) || aliases.length > 10 || !aliases.every(a => text(a, 100))) throw new Error("상품 별칭 형식 오류");
      }
    }
    if (target.urls !== undefined) {
      if (!Array.isArray(target.urls) || target.urls.length > 30 || !target.urls.every(u => typeof u === "string")) throw new Error("원문 URL 배열 형식 오류");
      for (const u of target.urls) {
        if (!/^https:\/\/blog\.naver\.com\/[a-zA-Z0-9_-]{2,64}\/\d+$/.test(canonicalSourceUrl(u))) throw new Error("네이버 게시물 URL만 지원합니다.");
      }
    }
    targets.push({
      shop: { id: String(shop.id), name: String(shop.name), address: String(shop.address) },
      products: (target.products as ResearchTarget["products"]).map(p => ({ id: p.id, name: p.name })),
      ...(target.shopAliases ? { shopAliases: target.shopAliases as string[] } : {}),
      ...(target.productAliases ? { productAliases: target.productAliases as Record<string, string[]> } : {}),
      ...(target.urls ? { urls: target.urls as string[] } : {}),
    });
  }
  if (new Set(shops.map(s => s.id)).size !== shops.length) throw new Error("조사 대상 매장이 중복되었습니다.");
  const names = new Map<string, string>();
  for (const target of raw.targets as ResearchTarget[]) {
    for (const product of target.products) {
      if (names.has(product.id) && names.get(product.id) !== product.name) throw new Error("같은 상품 ID의 이름이 다릅니다.");
      names.set(product.id, product.name);
    }
  }
  return { version: 1, maxDocuments: Number(maxDocuments), targets };
}

export function parseExtraction(value: unknown): Extraction {
  const e = object(value);
  const quoteLimit = e.evidence ? 900 : 300;
  if (typeof e.shopNameQuote !== "string" || e.shopNameQuote.length > quoteLimit || typeof e.addressQuote !== "string" || e.addressQuote.length > quoteLimit || typeof e.sponsored !== "boolean") throw new Error("매장/광고 추출 형식 오류");
  if (e.summary !== null && !text(e.summary, 180)) throw new Error("리뷰 요약 형식 오류");
  if (e.summaryQuote !== null && !text(e.summaryQuote, quoteLimit)) throw new Error("리뷰 근거 형식 오류");
  if (!Array.isArray(e.products) || e.products.length > 30 || !Array.isArray(e.prices) || e.prices.length > 30) throw new Error("상품/가격 추출 형식 오류");
  for (const raw of e.products) {
    const p = object(raw);
    if (!text(p.productId, 50) || !text(p.nameQuote, e.evidence ? 900 : 200)) throw new Error("상품 근거 형식 오류");
  }
  for (const raw of e.prices) {
    const p = object(raw);
    if (!text(p.productId, 50) || !Number.isSafeInteger(p.amountKrw) || Number(p.amountKrw) < 1 || Number(p.amountKrw) > 1_000_000 || !text(p.quote, e.evidence ? 900 : 200) || !text(p.observedDate, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(p.observedDate) || !text(p.dateQuote, e.evidence ? 900 : 120)) throw new Error("원화 가격/관찰일 추출 형식 오류");
  }
  return value as Extraction;
}

export function addressMatches(quote: string, address: string): boolean {
  const tokens = address.replace(/[,()]/g, " ").split(/\s+/);
  const numberIndex = tokens.findIndex(t => /^\d+(?:-\d+)?$/.test(t));
  if (numberIndex < 1) return false;
  // 도로명/지번과 건물번호의 연속 일치를 요구해 다른 지점 혼동을 줄인다.
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const street = tokens[numberIndex - 1];
  const number = tokens[numberIndex];
  const region = tokens[0].replace(/(?:특별자치도|특별자치시|특별시|광역시|도)$/, "");
  const district = tokens.slice(1, numberIndex - 1).filter(t => /[시군구]$/.test(t)).at(-1);
  if (!compact(quote).includes(compact(region)) || (district && !compact(quote).includes(compact(district)))) return false;
  return new RegExp(`${escape(street)}\\s*${escape(number)}(?![\\d-])`).test(normalized(quote));
}

function datesInQuote(quote: string): string[] {
  return [...quote.matchAll(/(\d{4})\s*(?:[.\-/]|년)\s*(\d{1,2})\s*(?:[.\-/]|월)\s*(\d{1,2})/g)]
    .map(m => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
}

function validateIdentity(doc: SourceDocument, target: ResearchTarget, e: Extraction): string | null {
  if (!evidenceQuotesValid(doc, e)) return "근거 ID/문서 해시 불일치";
  if (e.evidence?.adStatus === "unclear") return "광고 판단 보류";
  if (e.sponsored || advertisementStatus(doc.text) === "disclosed") return "광고/협찬 근거";
  if ((!e.evidence && !quoted(doc.text, e.shopNameQuote)) || !aliasMatch(e.shopNameQuote, [target.shop.name, ...target.shopAliases ?? []])) return "매장 이름 근거 불일치";
  if ((!e.evidence && !quoted(doc.text, e.addressQuote)) || !addressMatches(e.addressQuote, target.shop.address)) return "매장 주소 근거 불일치";
  return null;
}

function validateReview(doc: SourceDocument, e: Extraction): string | null {
  if (e.summary === null) return null;
  if (!e.summaryQuote) return "리뷰 요약 근거 없음";
  if (e.summaryQuote.trim().length < 15) return "리뷰 근거 길이 부족";
  if (!e.evidence && !quoted(doc.text, e.summaryQuote)) return "리뷰 원문 인용 불일치";
  if (FIRST_PERSON.test(e.summary)) return "리뷰 직접 경험 표현";
  if (containsProfanity(e.summary)) return "리뷰 부적절한 표현";
  return null;
}

function validateProduct(doc: SourceDocument, target: ResearchTarget, e: Extraction, p: Extraction["products"][number]): string | null {
  const product = target.products.find(t => t.id === p.productId);
  if (!product || (!e.evidence && !quoted(doc.text, p.nameQuote)) || !aliasMatch(p.nameQuote, [product.name, ...target.productAliases?.[p.productId] ?? []])) return "상품 이름 근거 불일치";
  return null;
}

function validatePrice(doc: SourceDocument, target: ResearchTarget, e: Extraction, price: Extraction["prices"][number], now: Date): string | null {
  const product = target.products.find(p => p.id === price.productId);
  if (!product || !e.products.some(p => p.productId === price.productId) || (!e.evidence && !quoted(doc.text, price.quote)) || !aliasMatch(price.quote, [product.name, ...target.productAliases?.[product.id] ?? []])) return "가격과 상품 연결 불일치";
  const amounts = [...price.quote.replace(/,/g, "").matchAll(/(?:₩|KRW\s*)\s*(\d+)(?![\d.])|(?<![\d.])(\d+)\s*원/g)].map(m => Number(m[1] ?? m[2]));
  if (new Set(amounts).size !== 1 || !amounts.includes(price.amountKrw)) return "원화 금액 근거 불일치";
  if ((!e.evidence && !quoted(doc.text, price.dateQuote)) || !datesInQuote(price.dateQuote).includes(price.observedDate) || !/방문|다녀|확인|구매|촬영|관찰|갔|가본/.test(price.dateQuote)) return "실제 관찰일 근거 불일치";
  let observed: number;
  try { observed = Date.parse(normalizePublicationDate(price.observedDate)); } catch { return "잘못된 가격 관찰일"; }
  if (observed > Date.parse(doc.publishedAt) || observed < now.getTime() - PRICE_MAX_DAYS * DAY) return "가격 관찰일 범위 초과";
  return null;
}

export function validateExtraction(doc: SourceDocument, target: ResearchTarget, e: Extraction, now: Date): string | null {
  const identity = validateIdentity(doc, target, e);
  if (identity) return identity;
  const review = validateReview(doc, e);
  if (review) return review;
  for (const p of e.products) { const error = validateProduct(doc, target, e, p); if (error) return error; }
  for (const p of e.prices) { const error = validatePrice(doc, target, e, p, now); if (error) return error; }
  return null;
}

export function partitionExtraction(doc: SourceDocument, target: ResearchTarget, input: Extraction, now: Date): { extraction: Extraction; fatal?: string; issues: string[] } {
  const e = structuredClone(input);
  const identity = validateIdentity(doc, target, e);
  if (identity) return { extraction: e, fatal: identity, issues: [] };
  const issues: string[] = [];
  const review = validateReview(doc, e);
  if (review) { issues.push(review); e.summary = null; e.summaryQuote = null; if (e.evidence) e.evidence.summary = []; }
  e.products = e.products.filter(p => { const reason = validateProduct(doc, target, input, p); if (reason) issues.push(reason); return !reason; });
  e.prices = e.prices.filter(p => { const reason = validatePrice(doc, target, e, p, now); if (reason) issues.push(reason); return !reason; });
  if (e.evidence) { e.evidence.products = e.evidence.products.filter(p => e.products.some(v => v.productId === p.productId)); e.evidence.prices = e.evidence.prices.filter(p => e.prices.some(v => v.productId === p.productId)); }
  return { extraction: e, issues, ...(!e.summary && !e.prices.length ? { fatal: issues[0] ?? "사용 가능한 요약/가격 근거 없음" } : {}) };
}

function validationCode(reason: string): string {
  const codes: Record<string, string> = {
    "근거 ID/문서 해시 불일치": "evidence_integrity_failed", "광고/협찬 근거": "advertisement_disclosed", "광고 판단 보류": "advertisement_unclear",
    "매장 이름 근거 불일치": "shop_name_mismatch", "매장 주소 근거 불일치": "shop_address_mismatch",
    "리뷰 요약 근거 없음": "summary_evidence_missing", "리뷰 근거 길이 부족": "summary_evidence_too_short", "리뷰 원문 인용 불일치": "summary_quote_mismatch",
    "리뷰 직접 경험 표현": "summary_experience_claim", "리뷰 부적절한 표현": "summary_profanity",
    "상품 이름 근거 불일치": "product_name_mismatch", "가격과 상품 연결 불일치": "price_product_mismatch", "원화 금액 근거 불일치": "price_amount_mismatch",
    "실제 관찰일 근거 불일치": "observation_date_unsupported", "잘못된 가격 관찰일": "observation_date_invalid", "가격 관찰일 범위 초과": "price_outdated",
    "사용 가능한 요약/가격 근거 없음": "no_usable_facts",
  };
  return codes[reason] ?? "validation_rejected";
}

export interface ResearchCache {
  get(key: string): Promise<unknown | null>;
  set(key: string, value: unknown): Promise<void>;
}

export async function researchSources(request: ResearchRequest, dependencies: {
  search(query: string, sort?: "date" | "sim"): Promise<BlogCandidate[]>;
  read(url: string): Promise<SourceDocument>;
  model: ResearchModel;
  now?: () => Date;
  cache?: ResearchCache;
  priceCatalog?: CatalogProduct[];
}): Promise<ResearchResult> {
  request = parseResearchRequest(request);
  const clock = dependencies.now ?? (() => new Date());
  const startedAt = clock().toISOString();
  const result: ResearchResult = { version: 1, shops: request.targets.map(t => t.shop), products: [...new Map(request.targets.flatMap(t => t.products).map(p => [p.id, p])).values()], sources: [],
    research: { model: dependencies.model.name, startedAt, finishedAt: startedAt, attemptedDocuments: 0, modelCalls: 0, audits: [], usage: [] } };
  const usageStart = dependencies.model.usage?.length ?? 0;
  const queues: { target: ResearchTarget; urls: string[] }[] = [];
  for (const target of request.targets) {
    let urls = target.urls;
    if (!urls?.length) {
      try {
        const query = `${target.shop.name} ${target.shop.address.split(/\s+/).slice(0, 2).join(" ")} ${dependencies.priceCatalog ? "상품 가격" : "후기"}`;
        const [accurate, recent] = await Promise.all([dependencies.search(query, "sim"), dependencies.search(query, "date")]);
        const ranked = rankBlogCandidates([...accurate, ...recent], { ...target.shop, aliases: target.shopAliases }, clock());
        urls = ranked.selected.map(c => c.url);
        for (const skipped of ranked.skipped) result.research.audits.push({ shopId: target.shop.id, url: skipped.url, status: "rejected", stage: "search", code: skipped.reason, reason: skipped.reason });
      } catch { result.research.audits.push({ shopId: target.shop.id, status: "failed", stage: "search", code: "search_failed", reason: "검색 API 실패: 권한/자격증명 확인 필요" }); continue; }
    }
    queues.push({ target, urls: [...new Set(urls)] });
  }
  const work: { target: ResearchTarget; rawUrl: string }[] = [];
  const maxLength = Math.max(0, ...queues.map(q => q.urls.length));
  for (let i = 0; i < maxLength; i++) for (const q of queues) if (q.urls[i]) work.push({ target: q.target, rawUrl: q.urls[i] });
  const seen = new Set<string>(), acceptedUrls = new Set<string>(), acceptedHashes = new Set<string>();
  const documents = new Map<string, SourceDocument>();
  for (const { target: originalTarget, rawUrl } of work) {
    let target = originalTarget;
    if (result.research.attemptedDocuments >= request.maxDocuments) break;
    let url: string;
    try { url = canonicalSourceUrl(rawUrl); } catch { continue; }
    const attemptKey = `${target.shop.id}:${url}`;
    if (!/^https:\/\/blog\.naver\.com\/[a-zA-Z0-9_-]{2,64}\/\d+$/.test(url) || seen.has(attemptKey) || acceptedUrls.has(attemptKey)) continue;
    seen.add(attemptKey); result.research.attemptedDocuments++;
    const start = clock().getTime();
    const audit: ResearchAudit = { shopId: target.shop.id, url, status: "failed", stage: "read", reason: "원문 접근/본문 추출 실패", code: "source_read_failed" };
    audit.timings = {};
    let stageStarted = start;
    const enterStage = (name: string) => {
      const time = clock().getTime();
      audit.timings![audit.stage!] = (audit.timings![audit.stage!] ?? 0) + Math.max(0, time - stageStarted);
      audit.stage = name; stageStarted = time;
    };
    result.research.audits.push(audit);
    const reject = (reason: string, code?: string) => { audit.status = "rejected"; audit.reason = reason; audit.code = code ?? validationCode(reason); };
    try {
      const doc = documents.get(url) ?? await dependencies.read(url); documents.set(url, doc);
      const now = clock(), published = Date.parse(doc.publishedAt), collected = Date.parse(doc.collectedAt);
      audit.bodySha256 = createHash("sha256").update(doc.text).digest("hex");
      if (acceptedHashes.has(`${target.shop.id}:${audit.bodySha256}`)) { reject("동일 본문 중복", "duplicate_body"); continue; }
      if (canonicalSourceUrl(doc.url) !== url || !Number.isFinite(published) || !Number.isFinite(collected) || published > collected || collected > now.getTime() || published < now.getTime() - REVIEW_MAX_DAYS * DAY || doc.text.length < 80 || doc.text.length > 20_000) { reject("원문 URL/날짜/본문 범위 불일치", "source_out_of_range"); continue; }
      if (dependencies.priceCatalog && published < now.getTime() - PRICE_MAX_DAYS * DAY) { reject("가격 수집 게시일 범위 초과", "price_source_outdated"); continue; }
      if (advertisementStatus(doc.text) === "disclosed") { reject("광고/협찬 근거", "advertisement_disclosed"); continue; }
      enterStage("match");
      if (!aliasMatch(doc.text, [target.shop.name, ...target.shopAliases ?? []]) || !addressMatches(doc.text, target.shop.address)) { reject("매장명/주소 근거 부족: 지점 확인 보류", "shop_match_unconfirmed"); continue; }
      if (dependencies.priceCatalog) {
        const selection = selectPriceProducts(doc.text, dependencies.priceCatalog);
        target = { ...target, products: selection.products, productAliases: selection.productAliases };
        audit.fieldIssues = selection.held;
        if (!selection.products.length) { reject("본문과 일치하는 고유 상품 시리즈 없음", "catalog_match_missing"); continue; }
        for (const product of selection.products) if (!result.products.some(p => p.id === product.id)) result.products.push(product);
      }
      const key = createHash("sha256").update(JSON.stringify({ policy: RESEARCH_POLICY_VERSION, hash: audit.bodySha256, target, model: dependencies.model.name })).digest("hex");
      enterStage("extract");
      let raw: unknown = await dependencies.cache?.get(`extract:${key}`) ?? null;
      if (raw === null) { result.research.modelCalls++; raw = await dependencies.model.extract(doc, target); await dependencies.cache?.set(`extract:${key}`, raw); }
      audit.rawExtraction = raw;
      const parsed = parseExtraction(raw);
      audit.extraction = parsed;
      enterStage("grounding");
      const partition = partitionExtraction(doc, target, parsed, now);
      audit.fieldIssues = [...audit.fieldIssues ?? [], ...partition.issues];
      if (partition.fatal) { reject(partition.fatal); continue; }
      const extraction = partition.extraction;
      enterStage("verify");
      const verificationKey = `verify:${key}:${createHash("sha256").update(JSON.stringify(extraction)).digest("hex")}`;
      let verificationRaw: unknown = await dependencies.cache?.get(verificationKey) ?? null;
      if (verificationRaw === null) { result.research.modelCalls++; verificationRaw = await dependencies.model.verify(doc, target, extraction); await dependencies.cache?.set(verificationKey, verificationRaw); }
      const verification = object(verificationRaw); audit.verification = verification;
      const shopSupported = verification.shopSupported ?? verification.supported;
      if (shopSupported !== true || verification.sponsored !== false) { reject("별도 AI 근거 검증 거절", "verification_rejected"); continue; }
      if ((verification.reviewSupported ?? verification.supported) !== true) { extraction.summary = null; extraction.summaryQuote = null; if (extraction.evidence) extraction.evidence.summary = []; audit.fieldIssues.push("AI 요약 의미 검증 거절"); }
      if (Array.isArray(verification.supportedPriceProductIds)) {
        extraction.prices = extraction.prices.filter(p => (verification.supportedPriceProductIds as unknown[]).includes(p.productId));
      } else if (verification.supported !== true) extraction.prices = [];
      if (extraction.evidence) extraction.evidence.prices = extraction.evidence.prices.filter(p => extraction.prices.some(v => v.productId === p.productId));
      if (!extraction.summary && !extraction.prices.length) { reject("사용 가능한 요약/가격 근거 없음", "no_usable_facts"); continue; }
      // 검증 중 필드별로 제거된 결과도 원래 근거 참조와 대조한다.
      if (!evidenceQuotesValid(doc, extraction)) { reject("근거 ID/문서 해시 불일치", "evidence_integrity_failed"); continue; }
      const evidence: Evidence = {
        id: `research-${createHash("sha256").update(`${target.shop.id}:${url}`).digest("hex").slice(0, 20)}`, url, platform: "naver_blog", authorKey: new URL(url).pathname.split("/")[1],
        publishedAt: doc.publishedAt, collectedAt: doc.collectedAt, shopId: target.shop.id, productIds: [...new Set(extraction.products.map(p => p.productId))],
        reviewed: true, shopMatchConfirmed: true, sponsored: false, ...(extraction.summary ? { summary: extraction.summary } : {}),
        prices: extraction.prices.map(p => ({ productId: p.productId, priceKrw: p.amountKrw, observedAt: normalizePublicationDate(p.observedDate), evidenceText: p.quote })),
        provenance: { method: "ai-checked", model: dependencies.model.name, bodySha256: audit.bodySha256, verifiedAt: clock().toISOString(), extraction },
      };
      result.sources.push(evidence); acceptedUrls.add(attemptKey); acceptedHashes.add(`${target.shop.id}:${audit.bodySha256}`);
      audit.extraction = extraction; audit.status = "accepted"; audit.code = "verified"; audit.reason = "원문 대조 및 별도 AI 검증 통과";
    } catch {
      if (audit.stage === "extract" && audit.rawExtraction === undefined) audit.rawExtraction = dependencies.model.lastRawExtraction;
      audit.code = `${audit.stage}_failed`;
      audit.reason = audit.stage === "read" ? "원문 접근/robots/본문 추출 실패" : audit.stage === "extract" ? "AI 추출 응답/형식 오류" : "AI 검증 호출/형식 오류";
    } finally {
      const finished = clock().getTime();
      audit.timings![audit.stage!] = (audit.timings![audit.stage!] ?? 0) + Math.max(0, finished - stageStarted);
      audit.elapsedMs = Math.max(0, finished - start);
    }
  }
  result.research.finishedAt = clock().toISOString();
  result.research.usage = dependencies.model.usage?.slice(usageStart) ?? [];
  parseResearch(result);
  return result;
}
