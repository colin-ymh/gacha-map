import { parsePriceCatalog, type CatalogProduct } from "./external-prices";
import { buildCatalogTaxonomy } from "./price-catalog-taxonomy";

export class PriceCatalogInputError extends Error {}
export interface PriceCatalogSnapshot {
  version: 1;
  source: "supabase_active_products";
  capturedAt: string;
  total: number;
  products: CatalogProduct[];
  coverage: { validJanProducts: number; unsupportedJanProducts: number };
  taxonomy: { capturedAt: string; seriesLinkedProducts: number; lineLinkedProducts: number };
}
function fail(): never { throw new PriceCatalogInputError("24시간 이내의 정규 분류를 포함한 전체 활성 상품 카탈로그 스냅샷이 필요합니다. catalog 명령으로 최신 DB 내보내기를 검증하세요."); }
function validHeader(raw: unknown, now: Date): asserts raw is { version: 1; source: "supabase_active_products"; capturedAt: string; total: number } {
  const s = raw as PriceCatalogSnapshot | null;
  if (!s || s.version !== 1 || s.source !== "supabase_active_products" || typeof s.capturedAt !== "string"
    || !Number.isFinite(Date.parse(s.capturedAt)) || !Number.isFinite(now.getTime()) || Date.parse(s.capturedAt) > now.getTime() || Date.parse(s.capturedAt) < now.getTime() - 86_400_000
    || !Number.isInteger(s.total) || s.total < 1 || s.total > 50_000) fail();
}
function validJan(value: string) {
  return /^\d{13}$/.test(value) && (10 - [...value.slice(0, 12)].reduce((sum, n, i) => sum + Number(n) * (i % 2 ? 3 : 1), 0) % 10) % 10 === Number(value[12]);
}
/** 전체 DB 내보내기를 변환한다. 16자리 상품 키를 JAN13으로 자르지 않는다. */
export function buildPriceCatalogSnapshot(raw: unknown, now = new Date()): PriceCatalogSnapshot {
  validHeader(raw, now);
  const s = raw as typeof raw & { rows?: unknown; taxonomyCapturedAt?: unknown };
  if (!Array.isArray(s.rows) || s.rows.length !== s.total) fail();
  if (typeof s.taxonomyCapturedAt !== "string") fail();
  validHeader({ ...s, capturedAt: s.taxonomyCapturedAt }, now);
  let unsupportedJanProducts = 0;
  const products = s.rows.map(row => {
    if (!row || typeof row.id !== "string" || typeof row.name !== "string" || row.status !== "active"
      || ![row.name_ko, row.name_ja, row.jan_code].every(x => x === null || x === undefined || typeof x === "string")) fail();
    const names = [...new Set([row.name_ko, row.name, row.name_ja].filter((n): n is string => typeof n === "string" && n.trim().length >= 1))];
    const aliases = names.slice(1).filter(n => n.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "").length >= 4);
    const series = row.name_parts?.series;
    const seriesNames = [series?.ko, series?.ja].filter((n): n is string => typeof n === "string" && n.trim().length > 0 && n.length <= 300);
    const jan = typeof row.jan_code === "string" && validJan(row.jan_code) ? row.jan_code : null;
    if (row.jan_code && !jan) unsupportedJanProducts++;
    const versionLabel = row.name_parts?.version;
    return { id: row.id, name: names[0], status: "active" as const, aliases, seriesNames: [...new Set(seriesNames)], janCodes: jan ? [jan] : [], taxonomy: buildCatalogTaxonomy(row.taxonomy),
      ...(typeof versionLabel === "string" && versionLabel.trim() ? { versionLabel } : {}) };
  });
  const parsed = parsePriceCatalog(products);
  return { version: 1, source: s.source, capturedAt: s.capturedAt, total: s.total, products: parsed,
    coverage: { validJanProducts: parsed.filter(p => p.janCodes?.length).length, unsupportedJanProducts },
    taxonomy: { capturedAt: s.taxonomyCapturedAt, seriesLinkedProducts: parsed.filter(p => p.taxonomy?.series.length).length, lineLinkedProducts: parsed.filter(p => p.taxonomy?.lines.length).length } };
}

export function parsePriceCatalogSnapshot(raw: unknown, now = new Date()): PriceCatalogSnapshot {
  validHeader(raw, now);
  const s = raw as PriceCatalogSnapshot;
  const products = parsePriceCatalog(s.products);
  if (!s.taxonomy || typeof s.taxonomy.capturedAt !== "string" || products.some(p => !p.taxonomy)
    || s.taxonomy.seriesLinkedProducts !== products.filter(p => p.taxonomy?.series.length).length
    || s.taxonomy.lineLinkedProducts !== products.filter(p => p.taxonomy?.lines.length).length) fail();
  validHeader({ ...s, capturedAt: s.taxonomy.capturedAt }, now);
  if (products.length !== s.total || products.some(p => p.status !== "active" || p.janCodes?.some(j => !validJan(j)))
    || !s.coverage || s.coverage.validJanProducts !== products.filter(p => p.janCodes?.length).length
    || !Number.isInteger(s.coverage.unsupportedJanProducts) || s.coverage.unsupportedJanProducts < 0 || s.coverage.unsupportedJanProducts + s.coverage.validJanProducts > s.total) fail();
  return { version: 1, source: s.source, capturedAt: s.capturedAt, total: s.total, products, coverage: { ...s.coverage }, taxonomy: { ...s.taxonomy } };
}
