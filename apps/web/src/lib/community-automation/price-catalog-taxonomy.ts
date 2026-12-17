export interface CatalogTaxon {
  id: string;
  names: string[];
  aliases: string[];
  relationType: "primary" | "collaboration" | "line";
  confidence: number;
  source: string;
}
export interface CatalogTaxonomy { series: CatalogTaxon[]; lines: CatalogTaxon[] }
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 100 && v.every(s => typeof s === "string" && s.trim().length > 0 && s.length <= 300);
function fail(): never { throw new Error("상품의 정규 분류/관계/승인 별칭을 확인하세요."); }

export function parseCatalogTaxonomy(value: unknown): CatalogTaxonomy {
  const raw = value as CatalogTaxonomy | null;
  if (!raw || !Array.isArray(raw.series) || !Array.isArray(raw.lines) || raw.series.length > 100 || raw.lines.length > 50) fail();
  const parse = (terms: CatalogTaxon[], role: "series" | "lines") => {
    const seen = new Set<string>();
    return terms.map(t => {
      if (!t || typeof t.id !== "string" || !uuid.test(t.id) || seen.has(t.id) || !strings(t.names) || !t.names.length || !strings(t.aliases)
        || !Number.isFinite(t.confidence) || t.confidence < 0.8 || t.confidence > 1 || typeof t.source !== "string" || !t.source.trim() || t.source.length > 200
        || !(role === "lines" ? t.relationType === "line" : ["primary", "collaboration"].includes(t.relationType))) fail();
      seen.add(t.id);
      return { id: t.id, names: [...t.names], aliases: [...t.aliases], relationType: t.relationType, confidence: t.confidence, source: t.source };
    });
  };
  return { series: parse(raw.series, "series"), lines: parse(raw.lines, "lines") };
}

/** 기존 정규 관계와 승인 별칭만 투영한다. 새 분류나 별칭을 만들지 않는다. */
export function buildCatalogTaxonomy(value: unknown): CatalogTaxonomy {
  const raw = value as { series?: unknown; lines?: unknown } | null;
  if (!raw || !Array.isArray(raw.series) || !Array.isArray(raw.lines) || raw.series.length > 100 || raw.lines.length > 50) fail();
  const project = (terms: unknown[], role: "series" | "lines") => terms.flatMap(value => {
    if (!value || typeof value !== "object") fail();
    const t = value as Record<string, unknown>;
    if (t.status !== "active" || (role === "series" && (t.merged_into_id != null || t.kind === "toy_line"))
      || (role === "lines" && t.category_type !== "line") || typeof t.confidence !== "number" || t.confidence < 0.8
      || !(role === "lines" ? t.relation_type === "line" : ["primary", "collaboration"].includes(String(t.relation_type)))) return [];
    if (!Array.isArray(t.aliases)) fail();
    const names = [...new Set([t.name_ko, t.name_ja, t.name_en].filter((s): s is string => typeof s === "string" && !!s.trim()))];
    const aliases = [...new Set(t.aliases.flatMap(a => {
      if (!a || typeof a !== "object") fail();
      return a.status === "approved" && typeof a.alias === "string" ? [a.alias] : [];
    }))];
    return [{ id: t.id, names, aliases, relationType: t.relation_type, confidence: t.confidence, source: t.source }];
  });
  return parseCatalogTaxonomy({ series: project(raw.series, "series"), lines: project(raw.lines, "lines") });
}
