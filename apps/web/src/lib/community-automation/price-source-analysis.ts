import { createHash } from "node:crypto";
import type { CatalogProduct } from "./external-prices";
import type { SourceDocument } from "./source-reader";
import type { PriceResearchTarget } from "./price-source-collection";
import { addressMatches } from "./research";
import { advertisementStatus, DAY_MS, PRICE_MAX_DAYS } from "./policy";
import { priceSourceSections, sectionImageEvidence, sourceLines } from "./price-source-sections";
import { priceProductCandidates } from "./price-product-candidates";

const compact = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export interface ReviewedProductAlias { productId: string; alias: string; reviewer: string; reviewedAt: string; note: string }

export function withReviewedPriceAliases(catalog: CatalogProduct[], value: unknown, now = new Date()): CatalogProduct[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error("검수 별칭 배열을 확인하세요.");
  const additions = new Map<string, string[]>();
  for (const a of value as ReviewedProductAlias[]) {
    if (!a || typeof a.productId !== "string" || !catalog.some(p => p.id === a.productId && p.status === "active")
      || typeof a.alias !== "string" || compact(a.alias).length < 7 || a.alias.length > 300
      || typeof a.reviewer !== "string" || !a.reviewer.trim() || typeof a.note !== "string" || !a.note.trim()
      || !Number.isFinite(Date.parse(a.reviewedAt)) || Date.parse(a.reviewedAt) > now.getTime()) throw new Error("상품 별칭의 대상/검수자/근거/날짜를 확인하세요.");
    additions.set(a.productId, [...new Set([...(additions.get(a.productId) ?? []), a.alias])]);
  }
  return catalog.map(p => {
    const aliases = [...new Set([...(p.aliases ?? []), ...(additions.get(p.id) ?? [])])];
    if (aliases.length > 10) throw new Error("상품별 별칭은 최대 10개입니다.");
    return { ...p, aliases };
  });
}

/** 검색용 초안만 생성한다. 모든 후보는 수동 검수가 필요하며 등록 입력으로 직접 사용할 수 없다. */
export function analyzePriceSource(document: SourceDocument, targets: PriceResearchTarget[], catalog: CatalogProduct[], now = new Date()) {
  const locatedLines = sourceLines(document);
  const lines = locatedLines.map(l => l.text);
  const sections = priceSourceSections(document, targets);
  const body = compact(document.text);
  const matches = catalog.filter(p => p.status === "active" && [p.name, ...p.aliases ?? []].some(name => {
    const n = compact(name);
    return n.length >= 7 && !p.seriesNames?.some(s => compact(s) === n) && body.includes(n);
  }));
  const publication = Date.parse(document.publishedAt);
  const sourceIssues: string[] = [];
  if (!Number.isFinite(publication) || publication > now.getTime() || publication < now.getTime() - 30 * DAY_MS) sourceIssues.push("source_date_out_of_range");
  if (advertisementStatus(document.text) !== "not_detected") sourceIssues.push("advertisement_review_required");
  const shopCandidates = targets.map(t => ({ shopId: t.shop.id, shopName: t.shop.name,
    nameMentioned: [t.shop.name, ...t.aliases].some(name => body.includes(compact(name))),
    addressMentioned: addressMatches(document.text, t.shop.address) }));
  if (!shopCandidates.some(s => s.nameMentioned && s.addressMentioned)) sourceIssues.push("shop_evidence_missing_or_ambiguous");
  // 날짜 근거 후보만 나열한다. 다른 문단의 방문일을 가격 관찰일로 자동 지정하지 않는다.
  const observationEvidence = lines.filter(s => /방문|촬영|확인|관찰|구매/.test(s) && /\d{4}\s*(?:년|[.\-/])\s*\d{1,2}\s*(?:월|[.\-/])\s*\d{1,2}/.test(s)).slice(0, 10);
  const candidates = [];
  const excludedContexts: { quote: string; reason: string }[] = [];
  for (let i = 0; i < lines.length && candidates.length < 30; i++) {
    const line = lines[i];
    const section = sections.find(s => locatedLines[i].offset >= s.start && locatedLines[i].offset < s.end);
    const amounts = [...line.matchAll(/(?<![\d.,])([1-9]\d{0,2}(?:,\d{3})+|[1-9]\d*)\s*(천\s*)?원/g)]
      .map(m => Number(m[1].replaceAll(",", "")) * (m[2] ? 1000 : 1)).filter(n => n <= 1_000_000);
    const explicitKrw = amounts.length > 0;
    const inPurchaseList = !!section && locatedLines.slice(0, i + 1).some(l => l.offset >= section.start && /^(?:구매|구입)(?:\s*[):：]|\s*목록|\s*내역)/.test(l.text.trim()));
    if (!explicitKrw && inPurchaseList && !/[$€¥￥円]|JPY|USD|EUR|CNY|달러|유로|위안|[\d,]\s*엔/i.test(line)) {
      for (const m of line.matchAll(/[（(]\s*([1-9]\d{0,2}(?:,\d{3})+)\s*[)）]/g)) {
        const value = Number(m[1].replaceAll(",", ""));
        if (value >= 1000 && value <= 1_000_000 && compact(line.slice(0, m.index)).length >= 4) amounts.push(value);
      }
    }
    if (!amounts.length) continue;
    if (!section || (!section.shopIds.length && (section.placeId || sections.length > 1 || (document.places?.length ?? 0) > 1))) {
      excludedContexts.push({ quote: line.slice(0, 900), reason: section?.placeId ? "other_shop_section" : "unassigned_shop_section" }); continue;
    }
    if (!/(?<!\d)(?:1\s*회|회당|한\s*번)/.test(line) && /지류|장당|누이류|피규어.{0,30}(?:행사|이벤트)/.test(line)) {
      excludedContexts.push({ quote: line.slice(0, 900), reason: "non_capsule_merchandise_price" }); continue;
    }
    const neighboring = locatedLines.slice(Math.max(0, i - 2), Math.min(lines.length, i + 2)).filter(l => l.offset >= section.start && l.offset < section.end);
    const context = neighboring.map(l => l.text).join("\n\n").slice(0, 900);
    let label = line.replace(/[（(]\s*[1-9]\d{0,2}(?:,\d{3})+\s*[)）]/g, "").replace(/(?<![\d.,])[1-9][\d,]*\s*(?:천\s*)?원.*$/g, "").replace(/(?:은|는)?\s*(?:1\s*회|회당|한\s*번)\s*(?:당|에)?\s*$/, "").trim();
    if (compact(label).length < 4 && i > 0 && locatedLines[i - 1].offset >= section.start && !/[\d,]+\s*원|[（(][\d,]+[)）]/.test(lines[i - 1])) label = lines[i - 1];
    const productMatch = priceProductCandidates(label, catalog);
    const products = productMatch.products;
    const reasons = [...sourceIssues, "manual_review_required"];
    if (products.length !== 1) reasons.push("product_missing_or_ambiguous");
    if (!["exact_name", "taxonomy_series_line"].includes(productMatch.basis)) reasons.push("product_name_review_required");
    if (productMatch.taxonomyEvidence?.ambiguousAliases) reasons.push("taxonomy_alias_ambiguous");
    if (productMatch.totalMatches > products.length) reasons.push("product_candidates_truncated");
    if (!explicitKrw) reasons.push("currency_inferred_from_purchase_context");
    if (section.shopIds.length !== 1) reasons.push("shop_evidence_missing_or_ambiguous");
    if (new Set(amounts).size !== 1) reasons.push("multiple_prices_in_line");
    const perDraw = /(?<!\d)(?:1\s*회|회당|한\s*번)\s*(?:당|에)?\s*[1-9][\d,]*\s*원/.test(line);
    if (!perDraw) reasons.push("per_draw_unit_missing");
    if (/세트|묶음|할인|쿠폰|중고|엔|JPY|품절|매진|예정|토큰/.test(context)) reasons.push("non_standard_price_context");
    if (!locatedLines.some(l => l.offset >= section.start && l.offset < section.end && observationEvidence.includes(l.text))) reasons.push("observation_date_missing");
    if (publication < now.getTime() - PRICE_MAX_DAYS * DAY_MS) reasons.push("price_publication_outdated");
    const priceOffsets = locatedLines.filter(l => l.offset >= section.start && l.offset < section.end && /[\d,]+\s*(?:천\s*)?원|[（(]\s*\d{1,3}(?:,\d{3})+\s*[)）]/.test(l.text)).map(l => l.offset);
    const imageEvidence = sectionImageEvidence(document, section, locatedLines[i].offset, priceOffsets);
    candidates.push({ status: "needs_review" as const, shopId: section.shopIds.length === 1 ? section.shopIds[0] : null, placeId: section.placeId,
      section: { start: section.start, end: section.end, name: section.name }, amountsKrw: [...new Set(amounts)],
      amountBasis: explicitKrw ? "explicit_krw" as const : "parenthesized_purchase" as const, priceQuote: line.slice(0, 900), context,
      productLabel: label, productMatchBasis: productMatch.basis, productMatchCount: productMatch.totalMatches, productTaxonomyEvidence: productMatch.taxonomyEvidence,
      productCandidates: products, imageEvidence, unit: perDraw ? "per_draw" as const : "unknown" as const, reasons });
  }
  return { version: 1 as const, analysisVersion: "shop_scoped_taxonomy_v2" as const, sourceUrl: document.url, sourceKind: "external_blog" as const,
    publishedAt: document.publishedAt, collectedAt: document.collectedAt,
    bodySha256: createHash("sha256").update(document.text).digest("hex"),
    databaseWrites: false as const, modelCalls: 0, status: "needs_review" as const,
    shopCandidates, sections, observationEvidence, candidates,
    productMentions: matches.slice(0, 30).map(p => ({ id: p.id, name: p.name })),
    imagesForReview: document.images ?? [], sourceIssues, excludedContexts };
}
