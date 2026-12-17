import type { CatalogProduct } from "./external-prices";

const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
interface MatchGroup { start: number; end: number; ids: string[]; terms: string[] }
function matchGroups(label: string, catalog: CatalogProduct[], role: "series" | "lines"): MatchGroup[] {
  const text = key(label), dictionary = new Map<string, Set<string>>();
  for (const p of catalog) {
    if (p.status !== "active") continue;
    for (const t of p.taxonomy?.[role] ?? []) {
      for (const name of [...t.names, ...t.aliases]) {
        if (key(name).length < 2) continue;
        const ids = dictionary.get(name) ?? new Set<string>(); ids.add(t.id); dictionary.set(name, ids);
      }
    }
  }
  const spans: MatchGroup[] = [];
  for (const [term, ids] of dictionary) {
    const n = key(term);
    let at = text.indexOf(n);
    while (at >= 0) { spans.push({ start: at, end: at + n.length, ids: [...ids], terms: [term] }); at = text.indexOf(n, at + 1); }
  }
  const longest = spans.filter(s => !spans.some(other => other.start <= s.start && other.end >= s.end && other.end - other.start > s.end - s.start))
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const groups: MatchGroup[] = [];
  for (const span of longest) {
    const previous = groups.at(-1);
    if (previous && span.start < previous.end) {
      previous.end = Math.max(previous.end, span.end);
      previous.ids = [...new Set([...previous.ids, ...span.ids])]; previous.terms = [...new Set([...previous.terms, ...span.terms])];
    } else groups.push({ ...span });
  }
  return groups;
}

function versions(value: string): string[] {
  const normalized = value.normalize("NFKC").toLowerCase();
  const matches = [...normalized.matchAll(/(?:第\s*)?(\d+)\s*(?:탄|弾|단)|(?:vol\.?|volume|시리즈)\s*(\d+)/g)].map(m => String(Number(m[1] ?? m[2])));
  const trailing = /(\d+)\s*(?:[（(]?(?:재판|再販)[)）]?)?$/.exec(normalized);
  if (trailing) matches.push(String(Number(trailing[1])));
  return [...new Set(matches)];
}

/** 정규 IP/시리즈와 제품 계열의 교집합. 문자열 번역이나 새 별칭을 생성하지 않는다. */
export function matchPriceTaxonomy(label: string, catalog: CatalogProduct[]) {
  let series = matchGroups(label, catalog, "series"), lines = matchGroups(label, catalog, "lines");
  const overlaps = (a: MatchGroup, b: MatchGroup) => a.start < b.end && b.start < a.end;
  const independentSeries = series.filter(s => !lines.some(l => overlaps(s, l)));
  const independentLines = lines.filter(l => !series.some(s => overlaps(s, l)));
  const axisOverlaps = series.filter(s => lines.some(l => overlaps(s, l))).map(s => ({ terms: s.terms, seriesIds: s.ids }));
  // 별도 IP가 명시돼 있으면 두 축에 겹치는 명칭은 line으로 해석한다.
  // 한 명칭만으로 IP+line이 모두 확인됐다고 처리하지 않는다.
  if (independentSeries.length) series = independentSeries;
  else if (independentLines.length) lines = independentLines;
  const independentAxes = independentSeries.length > 0 || independentLines.length > 0;
  const complete = series.length > 0 && lines.length > 0 && independentAxes;
  const requestedVersions = versions(label);
  const products = complete ? catalog.filter(p => p.status === "active"
    && series.every(g => p.taxonomy?.series.some(t => g.ids.includes(t.id)))
    && lines.every(g => p.taxonomy?.lines.some(t => g.ids.includes(t.id)))
    && requestedVersions.every(v => [p.name, ...p.aliases ?? [], p.versionLabel ?? ""].some(n => versions(n).includes(v)))
    && (!/재판|再販|재발매|reissue/i.test(label) || [p.name, ...p.aliases ?? []].some(n => /재판|再販|재발매|reissue/i.test(n)))) : [];
  return { complete, products, evidence: {
    series: series.map(g => ({ ids: g.ids, terms: g.terms })), lines: lines.map(g => ({ ids: g.ids, terms: g.terms })),
    ambiguousAliases: [...series, ...lines].some(g => g.ids.length > 1), axisOverlaps, requestedVersions,
    relations: products.slice(0, 10).map(p => ({ productId: p.id,
      series: (p.taxonomy?.series ?? []).filter(t => series.some(g => g.ids.includes(t.id))).map(t => ({ id: t.id, relationType: t.relationType, confidence: t.confidence, source: t.source })),
      lines: (p.taxonomy?.lines ?? []).filter(t => lines.some(g => g.ids.includes(t.id))).map(t => ({ id: t.id, relationType: t.relationType, confidence: t.confidence, source: t.source })) })) } };
}
