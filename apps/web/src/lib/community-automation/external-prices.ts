import { createHash } from "node:crypto";
import type { ResearchResult, ResearchTarget } from "./research";
import { parseCatalogTaxonomy, type CatalogTaxonomy } from "./price-catalog-taxonomy";

export interface CatalogProduct {
  id: string;
  name: string;
  status: "active" | "inactive";
  aliases?: string[];
  seriesNames?: string[];
  janCodes?: string[];
  taxonomy?: CatalogTaxonomy;
  versionLabel?: string;
}

const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export function parsePriceCatalog(value: unknown): CatalogProduct[] {
  if (!Array.isArray(value) || value.length > 50_000) throw new Error("상품 카탈로그는 최대 50,000개 배열입니다.");
  const ids = new Set<string>();
  for (const item of value) {
    if (!item || typeof item !== "object" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(item.id)
      || typeof item.name !== "string" || item.name.trim().length < 1 || item.name.length > 300
      || !["active", "inactive"].includes(item.status) || ids.has(item.id)
      || (item.aliases !== undefined && (!Array.isArray(item.aliases) || item.aliases.length > 10 || !item.aliases.every((a: unknown) => typeof a === "string" && normalize(a).length >= 4 && a.length <= 300)))
      || (item.seriesNames !== undefined && (!Array.isArray(item.seriesNames) || item.seriesNames.length > 10 || !item.seriesNames.every((a: unknown) => typeof a === "string" && a.length > 0 && a.length <= 300)))
      || (item.janCodes !== undefined && (!Array.isArray(item.janCodes) || item.janCodes.length > 10 || !item.janCodes.every((a: unknown) => typeof a === "string" && /^\d{13}$/.test(a))))
      || (item.versionLabel !== undefined && (typeof item.versionLabel !== "string" || !item.versionLabel.trim() || item.versionLabel.length > 100))) {
      throw new Error("상품 카탈로그 ID/이름/상태/별칭을 확인하세요.");
    }
    ids.add(item.id);
    if (item.taxonomy !== undefined) parseCatalogTaxonomy(item.taxonomy);
  }
  return value.map(p => ({ id: p.id, name: p.name, status: p.status, ...(p.aliases ? { aliases: [...p.aliases] } : {}), ...(p.seriesNames ? { seriesNames: [...p.seriesNames] } : {}), ...(p.janCodes ? { janCodes: [...p.janCodes] } : {}), ...(p.taxonomy ? { taxonomy: parseCatalogTaxonomy(p.taxonomy) } : {}), ...(p.versionLabel ? { versionLabel: p.versionLabel } : {}) }));
}

/** 후보 선택일 뿐 최종 연결은 원문 근거와 독립 검증을 거친다. */
export function selectPriceProducts(text: string, catalog: CatalogProduct[]): { products: ResearchTarget["products"]; productAliases: Record<string, string[]>; held: string[] } {
  const body = normalize(text);
  const owners = new Map<string, Set<string>>();
  const eligibleNames = new Map<string, string[]>();
  for (const p of catalog) {
    if (p.status !== "active" || !p.seriesNames?.length) continue;
    for (const name of [p.name, ...p.aliases ?? []]) {
      const key = normalize(name);
      if (key.length < 7 || p.seriesNames?.some(series => normalize(series) === key)) continue;
      const names = eligibleNames.get(p.id) ?? [];
      names.push(name); eligibleNames.set(p.id, names);
      const ids = owners.get(key) ?? new Set<string>();
      ids.add(p.id); owners.set(key, ids);
    }
  }
  const held: string[] = [];
  const matched = new Set<string>();
  for (const [name, ids] of owners) {
    // 이름 뒤 숫자가 이어지는 경우 1탄을 10탄으로 연결하지 않는다.
    let at = body.indexOf(name);
    let found = false;
    while (at >= 0) {
      if (!/\d/.test(body[at + name.length] ?? "")) { found = true; break; }
      at = body.indexOf(name, at + 1);
    }
    if (!found) continue;
    if (ids.size !== 1) { held.push(`ambiguous_name:${name}`); continue; }
    matched.add([...ids][0]);
  }
  const products = catalog.filter(p => matched.has(p.id));
  if (products.length > 30) return { products: [], productAliases: {}, held: [...held, "too_many_products"] };
  return {
    products: products.map(p => ({ id: p.id, name: eligibleNames.get(p.id)![0] })),
    productAliases: Object.fromEntries(products.map(p => [p.id, eligibleNames.get(p.id)!.slice(1)])), held,
  };
}

export function buildExternalPriceProposals(result: ResearchResult) {
  const held: { sourceId: string; productId: string; reason: string }[] = [];
  const observations = result.sources.flatMap(source => source.prices.map(price => ({ source, price })));
  const proposals = observations.flatMap(({ source, price }) => {
    const quote = price.evidenceText;
    let reason: string | undefined;
    if (!source.provenance || !source.reviewed || !source.shopMatchConfirmed || source.sponsored) reason = "unverified_source";
    else if (/세트|묶음|할인|쿠폰|배송|중고|대행|엔|JPY|품절|매진|예정/i.test(quote)) reason = "non_standard_or_unavailable_price";
    else if (!new RegExp(`(?<![\\d])(?:1\\s*회|한\\s*번|1\\s*번|한\\s*회|회당)\\s*(?:당|에|가격은|가격|는|은|:)?\\s*(?:₩|KRW\\s*)?${price.priceKrw}\\s*원`).test(quote.replace(/,/g, ""))) reason = "per_draw_unit_missing";
    else if (observations.some(other => other.source.shopId === source.shopId && other.price.productId === price.productId && other.price.priceKrw !== price.priceKrw)) reason = "conflicting_prices";
    if (reason) { held.push({ sourceId: source.id, productId: price.productId, reason }); return []; }
    return [{
      id: createHash("sha256").update(JSON.stringify([source.shopId, price.productId, source.url, price.observedAt, price.priceKrw])).digest("hex"),
      shopId: source.shopId, productId: price.productId, priceKrw: price.priceKrw,
      shop: result.shops.find(s => s.id === source.shopId), product: result.products.find(p => p.id === price.productId),
      unit: "per_draw" as const, sourceKind: "external_blog" as const, sourceUrl: source.url,
      observedAt: price.observedAt, publishedAt: source.publishedAt, collectedAt: source.collectedAt,
      evidenceText: quote, bodySha256: source.provenance!.bodySha256,
      status: "proposed" as const,
    }];
  });
  return { version: 1 as const, generatedAt: result.research.finishedAt, databaseWrites: false as const,
    proposals: [...new Map(proposals.map(p => [p.id, p])).values()], held, research: result.research };
}
