// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildCatalogTaxonomy, parseCatalogTaxonomy, type CatalogTaxon } from "../price-catalog-taxonomy";
import { buildPriceCatalogSnapshot, parsePriceCatalogSnapshot } from "../price-catalog-snapshot";
import { priceProductCandidates } from "../price-product-candidates";
import { matchPriceTaxonomy } from "../price-taxonomy-match";
import type { CatalogProduct } from "../external-prices";

const id = (n: number) => `10000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const series: CatalogTaxon = { id: id(1), names: ["은혼", "銀魂"], aliases: ["긴타마", "Gintama"], relationType: "primary", confidence: 1, source: "name_parts" };
const otherSeries: CatalogTaxon = { ...series, id: id(2), names: ["원신", "原神"], aliases: [] };
const line: CatalogTaxon = { id: id(3), names: ["네무라세타이", "ねむらせ隊"], aliases: ["수면대"], relationType: "line", confidence: 1, source: "known_product_line_term" };
const otherLine: CatalogTaxon = { ...line, id: id(4), names: ["메지루시", "めじるし"], aliases: [] };
const product = (n: number, s = series, l = line): CatalogProduct => ({ id: id(n), name: s.names[0], aliases: [`${s.names[1]} ${l.names[1]}`], seriesNames: s.names,
  status: "active", taxonomy: { series: [s], lines: [l] } });
const a = product(11), wrongLine = product(12, series, otherLine), wrongIp = product(13, otherSeries);

describe("기존 정규 시리즈와 라인으로 상품 좁히기", () => {
  it("한국어·일본어·승인 별칭을 같은 ID로 해석해 다른 IP와 라인을 제외한다", () => {
    for (const label of ["은혼 네무라세타이", "銀魂 ねむらせ隊", "긴타마 수면대", "Gintama 네무라세타이"]) {
      const r = priceProductCandidates(label, [a, wrongLine, wrongIp]);
      expect(r.basis).toBe("taxonomy_series_line"); expect(r.products).toEqual([{ id: a.id, name: a.name }]);
      expect(r.taxonomyEvidence?.series[0].ids).toEqual([series.id]); expect(r.taxonomyEvidence?.lines[0].ids).toEqual([line.id]);
    }
  });
  it("알려진 시리즈·라인 조합이 없으면 이름이나 시리즈 점수로 다른 상품을 살려내지 않는다", () => {
    const r = priceProductCandidates("원신 메지루시", [a, wrongLine, wrongIp]);
    expect(r.basis).toBe("taxonomy_conflict"); expect(r.products).toEqual([]);
  });
  it("복수 IP를 명시한 경우 모든 IP가 연결된 콜라보 상품만 남긴다", () => {
    const combo = { ...product(14), taxonomy: { series: [series, { ...otherSeries, relationType: "collaboration" as const }], lines: [line] } };
    expect(priceProductCandidates("은혼 원신 네무라세타이", [a, wrongIp, combo]).products.map(p => p.id)).toEqual([combo.id]);
  });
  it("라인과 시리즈 양쪽에 같은 이름이 있어도 별도 IP가 있으면 라인으로 해석한다", () => {
    const ip = { ...series, id: id(5), names: ["Dr.MORICKY"], aliases: [] };
    const overlap = { ...series, id: id(6), names: ["메지루시"], aliases: [] };
    const p = product(15, ip, otherLine), legacy = product(16, overlap, otherLine);
    const r = priceProductCandidates("Dr.moricky 닥터 모리키 메지루시", [p, legacy]);
    expect(r.products.map(p => p.id)).toEqual([p.id]);
    expect(r.taxonomyEvidence?.axisOverlaps[0].seriesIds).toEqual([overlap.id]);
    expect(matchPriceTaxonomy("메지루시", [p, legacy]).complete).toBe(false);
  });
  it("일반 시리즈·라인 단독으로 두 축이 모두 확인됐다고 표시하지 않는다", () => {
    expect(matchPriceTaxonomy("은혼", [a]).complete).toBe(false);
    expect(matchPriceTaxonomy("네무라세타이", [a]).complete).toBe(false);
  });
  it("2탄·20탄·전각 숫자와 일본어 번호를 구분하고 번호가 없으면 복수 후보를 유지한다", () => {
    const two = { ...a, id: id(17), aliases: ["銀魂 ねむらせ隊2"], versionLabel: "第2弾" };
    const twenty = { ...a, id: id(18), aliases: ["銀魂 ねむらせ隊20"], versionLabel: "第20弾" };
    for (const label of ["은혼 네무라세타이 2탄", "銀魂 ねむらせ隊 第２弾", "은혼 네무라세타이 vol.2"]) expect(priceProductCandidates(label, [two, twenty]).products.map(p => p.id)).toEqual([two.id]);
    expect(priceProductCandidates("은혼 네무라세타이", [two, twenty]).totalMatches).toBe(2);
    expect(priceProductCandidates("은혼 네무라세타이 20탄", [two]).products).toEqual([]);
  });
  it("재판을 명시하면 재판 후보만 사용하고 미기재 시 출시 레코드 차이를 보존한다", () => {
    const reprint = { ...a, id: id(19), aliases: ["銀魂 ねむらせ隊（再販）"] };
    expect(priceProductCandidates("은혼 네무라세타이 재판", [a, reprint]).products.map(p => p.id)).toEqual([reprint.id]);
    expect(priceProductCandidates("은혼 네무라세타이", [a, reprint]).totalMatches).toBe(2);
  });
  it("서로 다른 ID에 같은 별칭이 있으면 모호성을 숨기지 않는다", () => {
    const alias = { ...series, aliases: ["공통이름"] }, aliasOther = { ...otherSeries, aliases: ["공통이름"] };
    const r = priceProductCandidates("공통이름 네무라세타이", [product(21, alias), product(22, aliasOther)]);
    expect(r.totalMatches).toBe(2); expect(r.taxonomyEvidence?.ambiguousAliases).toBe(true);
  });
  it("더 긴 시리즈 이름 안의 짧은 시리즈명을 별도 IP 조건으로 중복 적용하지 않는다", () => {
    const child = { ...series, id: id(7), names: ["은혼 스핀오프"], aliases: [] };
    expect(priceProductCandidates("은혼 스핀오프 네무라세타이", [a, product(23, child)]).products.map(p => p.id)).toEqual([id(23)]);
  });
});

describe("정규 분류 내보내기 검증", () => {
  const rawTerm = (role: "series" | "lines") => ({ id: role === "series" ? series.id : line.id, name_ko: role === "series" ? "은혼" : "네무라세타이", name_ja: role === "series" ? "銀魂" : "ねむらせ隊", name_en: null,
    status: "active", merged_into_id: null, kind: "manga", category_type: "line", relation_type: role === "series" ? "primary" : "line", confidence: 1, source: "canonical_db",
    aliases: [{ alias: "승인별칭", status: "approved" }, { alias: "미승인별칭", status: "pending" }] });
  it("승인 별칭과 활성 정규 연결만 포함하고 미승인·병합·비활성·낮은 신뢰도·일반 카테고리는 제외한다", () => {
    const taxonomy = buildCatalogTaxonomy({ series: [rawTerm("series"), { ...rawTerm("series"), id: id(30), merged_into_id: series.id }, { ...rawTerm("series"), id: id(31), kind: "toy_line" }],
      lines: [rawTerm("lines"), { ...rawTerm("lines"), id: id(32), status: "inactive" }, { ...rawTerm("lines"), id: id(33), confidence: 0.5 }, { ...rawTerm("lines"), id: id(34), category_type: "genre" }] });
    expect(taxonomy.series).toHaveLength(1); expect(taxonomy.lines).toHaveLength(1);
    expect(taxonomy.lines[0].aliases).toEqual(["승인별칭"]);
    expect(parseCatalogTaxonomy(taxonomy)).toEqual(taxonomy);
    expect(() => parseCatalogTaxonomy({ ...taxonomy, series: [...taxonomy.series, ...taxonomy.series] })).toThrow();
  });
  it("전체 스냅샷에서 분류가 빠졌거나 만료됐으면 조용히 이전 이름 매칭으로 돌아가지 않는다", () => {
    const now = new Date("2026-11-30T03:00:00Z");
    const raw = { version: 1, source: "supabase_active_products", capturedAt: "2026-11-30T02:00:00Z", taxonomyCapturedAt: "2026-11-30T02:00:00Z", total: 1,
      rows: [{ id: a.id, name: "銀魂 ねむらせ隊", name_ko: "은혼", name_ja: "銀魂 ねむらせ隊", status: "active", jan_code: null, taxonomy: { series: [rawTerm("series")], lines: [rawTerm("lines")] } }] };
    const s = buildPriceCatalogSnapshot(raw, now);
    expect(s.taxonomy).toMatchObject({ seriesLinkedProducts: 1, lineLinkedProducts: 1 });
    expect(priceProductCandidates("은혼 네무라세타이", s.products).products).toHaveLength(1);
    expect(() => buildPriceCatalogSnapshot({ ...raw, taxonomyCapturedAt: undefined }, now)).toThrow();
    expect(() => buildPriceCatalogSnapshot({ ...raw, rows: [{ ...raw.rows[0], taxonomy: undefined }] }, now)).toThrow();
    expect(() => parsePriceCatalogSnapshot({ ...s, taxonomy: undefined }, now)).toThrow();
    expect(() => parsePriceCatalogSnapshot({ ...s, taxonomy: { ...s.taxonomy, capturedAt: "2026-11-28T00:00:00Z" } }, now)).toThrow();
  });
});
