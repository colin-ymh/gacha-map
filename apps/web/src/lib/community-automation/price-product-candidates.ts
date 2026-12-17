import type { CatalogProduct } from "./external-prices";
import { matchPriceTaxonomy } from "./price-taxonomy-match";
const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const words = (s: string) => s.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter(w => w.length >= 2 && !/^\d+$/.test(w)) ?? [];

/** 상품별 임시 별칭 없이 마스터의 이름/별칭/시리즈에서 검수 후보를 검색한다. */
export function priceProductCandidates(label: string, catalog: CatalogProduct[]) {
  const taxonomy = matchPriceTaxonomy(label, catalog);
  if (taxonomy.complete) return { products: taxonomy.products.slice(0, 10).map(p => ({ id: p.id, name: p.name })),
    basis: taxonomy.products.length ? "taxonomy_series_line" : "taxonomy_conflict", totalMatches: taxonomy.products.length, taxonomyEvidence: taxonomy.evidence };
  const text = key(label);
  const tokens = [...new Set(words(label).filter(t => !["구매", "가격", "가챠", "입니다", "원입니다", "1회"].includes(t)))];
  const exact: CatalogProduct[] = [], partial: CatalogProduct[] = [], series: CatalogProduct[] = [];
  for (const p of catalog) {
    if (p.status !== "active") continue;
    const names = [p.name, ...p.aliases ?? []], full = names.map(key);
    const exactName = full.some(n => n.length >= 7 && !p.seriesNames?.some(s => key(s) === n)
      && new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + (/\d$/.test(n) ? "(?!\\d)" : ""), "u").test(text));
    if (exactName) { exact.push(p); continue; }
    // 버전이 다른 상품을 같은 단어 후보로 올리지 않는다.
    const versions = label.match(/(?<!\d)\d+\s*(?:탄|弾|단)|(?:vol\.?|시리즈)\s*\d+/gi) ?? [];
    if (versions.some(v => !names.some(n => key(n).includes(key(v))))) continue;
    const matched = tokens.filter(t => full.some(n => n.includes(key(t))));
    const seriesMatch = (p.seriesNames ?? []).some(s => key(s).length >= 2 && text.includes(key(s)));
    if (tokens.length >= 2 && matched.length === tokens.length && matched.some(t => t.length >= 3) && !full.every(n => (p.seriesNames ?? []).some(s => key(s) === n))) partial.push(p);
    else if (seriesMatch) series.push(p);
  }
  const selected = exact.length ? exact : partial.length ? partial : series;
  const basis = exact.length ? "exact_name" : partial.length ? "name_tokens" : selected.length ? "series_only" : "none";
  return { products: selected.slice(0, 10).map(p => ({ id: p.id, name: p.name })), basis, totalMatches: selected.length, taxonomyEvidence: null };
}
