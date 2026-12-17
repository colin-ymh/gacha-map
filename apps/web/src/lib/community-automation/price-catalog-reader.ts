import { createClient } from "@supabase/supabase-js";
import { buildPriceCatalogSnapshot } from "./price-catalog-snapshot";
import type { PriceResearchTarget } from "./price-source-collection";

type Row = Record<string, unknown>;
interface TableSpec { table: string; columns: string; order: string[]; filter?: [string, string | string[]]; max: number }
const TABLES: TableSpec[] = [
  { table: "gacha_products", columns: "id,name,name_ko,name_ja,status,jan_code,name_parts", order: ["id"], filter: ["status", "active"], max: 50_000 },
  { table: "gacha_series", columns: "id,name_ko,name_ja,name_en,kind,status,merged_into_id", order: ["id"], max: 50_000 },
  { table: "gacha_series_aliases", columns: "id,series_id,alias,status", order: ["id"], filter: ["status", "approved"], max: 50_000 },
  { table: "gacha_product_series", columns: "product_id,series_id,relation_type,confidence,source", order: ["product_id", "series_id"], filter: ["relation_type", ["primary", "collaboration"]], max: 100_000 },
  { table: "gacha_categories", columns: "id,name_ko,name_ja,name_en,status,category_type", order: ["id"], max: 10_000 },
  { table: "gacha_category_aliases", columns: "id,category_id,alias,status", order: ["id"], filter: ["status", "approved"], max: 50_000 },
  { table: "gacha_product_categories", columns: "product_id,category_id,relation_type,confidence,source", order: ["product_id", "category_id"], filter: ["relation_type", "line"], max: 100_000 },
];
export class PriceDatabaseReadError extends Error {}
const fail = (code: string): never => { throw new PriceDatabaseReadError(code); };

/** 실행 환경을 수정하지 않고 지정 프로젝트에서 SELECT만 허용한다. */
export function createPriceDatabaseReader(projectRef: string, env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch) {
  const dedicated = env.COMMUNITY_SUPABASE_URL !== undefined || env.COMMUNITY_SUPABASE_SERVICE_ROLE_KEY !== undefined;
  const collector = env.SUPABASE_URL !== undefined || env.SUPABASE_SECRET_KEY !== undefined;
  const rawUrl = dedicated ? env.COMMUNITY_SUPABASE_URL : collector ? env.SUPABASE_URL : env.NEXT_PUBLIC_SUPABASE_URL;
  const key = dedicated ? env.COMMUNITY_SUPABASE_SERVICE_ROLE_KEY : collector ? env.SUPABASE_SECRET_KEY : env.SUPABASE_SERVICE_ROLE_KEY;
  let url: URL;
  try { url = new URL(rawUrl ?? ""); } catch { return fail("database_configuration_missing"); }
  if (!/^[a-z0-9]{20}$/.test(projectRef) || url.origin !== `https://${projectRef}.supabase.co` || url.pathname !== "/" || url.search || url.hash || url.username || url.password || !key) return fail("database_project_or_credentials_mismatch");
  let requests = 0;
  const client = createClient(url.origin, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }, global: { fetch: async (input, init) => {
    const target = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET" || init?.body || target.origin !== url.origin || !target.pathname.startsWith("/rest/v1/")) return fail("database_non_read_request_blocked");
    if (++requests > 250) return fail("database_request_limit_exceeded");
    return fetcher(input, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) });
  } } });
  const select = (s: TableSpec, columns: string, count = false) => {
    let q = client.from(s.table).select(columns, count ? { count: "exact" } : {});
    if (s.filter) q = Array.isArray(s.filter[1]) ? q.in(s.filter[0], s.filter[1]) : q.eq(s.filter[0], s.filter[1]);
    return q;
  };
  const manifest = async () => {
    const result: Record<string, { count: number; watermark: string | null }> = {};
    for (const s of TABLES) {
      const r = await select(s, "updated_at", true).order("updated_at", { ascending: false }).limit(1);
      if (r.error || !Number.isInteger(r.count) || r.count! < 0 || r.count! > s.max) return fail("catalog_manifest_read_failed");
      const data: unknown = r.data;
      if (!Array.isArray(data) || (r.count! > 0 && (!data[0] || typeof data[0] !== "object" || typeof data[0].updated_at !== "string"))) return fail("catalog_manifest_read_failed");
      result[s.table] = { count: r.count!, watermark: data[0]?.updated_at ?? null };
    }
    return result;
  };
  return {
    projectRef,
    get requests() { return requests; },
    async registrationSnapshot() {
      const readTable = async (table: string, columns: string, max: number) => {
        const manifest = async () => {
          const r = await client.from(table).select("updated_at", { count: "exact" }).order("updated_at", { ascending: false }).limit(1);
          if (r.error || !Number.isInteger(r.count) || r.count! > max || r.count! < 0) return fail("registration_manifest_failed");
          return { count: r.count!, updatedAt: r.data?.[0]?.updated_at ?? null };
        };
        const before = await manifest(), rows: Row[] = [];
        for (let offset = 0; offset < before.count; offset += 1000) {
          const r = await client.from(table).select(columns).order("id").range(offset, Math.min(before.count - 1, offset + 999));
          if (r.error || !Array.isArray(r.data) || r.data.length !== Math.min(1000, before.count - offset)) return fail("registration_snapshot_incomplete");
          rows.push(...r.data as unknown as Row[]);
        }
        if (new Set(rows.map(r => r.id)).size !== rows.length || JSON.stringify(before) !== JSON.stringify(await manifest())) return fail("registration_snapshot_changed");
        return rows;
      };
      const shops = await readTable("shops", "id,name,address,status", 10_000);
      const existing = await readTable("shop_gacha_products", "id,shop_id,gacha_product_id", 50_000);
      return { version: 1 as const, projectRef, capturedAt: new Date().toISOString(), shops: shops.map(s => ({ id: String(s.id), name: String(s.name), address: String(s.address), status: String(s.status) })),
        existing: existing.map(r => ({ shopId: String(r.shop_id), productId: String(r.gacha_product_id) })) };
    },
    async refreshCatalog() {
      const capturedAt = new Date().toISOString(), before = await manifest();
      const data = new Map<string, Row[]>();
      for (const s of TABLES) {
        const total = before[s.table].count, rows: Row[] = [], seen = new Set<string>();
        for (let offset = 0; offset < total; offset += 1000) {
          let query = select(s, s.columns);
          for (const column of s.order) query = query.order(column, { ascending: true });
          const page = await query.range(offset, Math.min(total - 1, offset + 999));
          if (page.error || !Array.isArray(page.data) || page.data.length !== Math.min(1000, total - offset)) return fail("catalog_page_missing_or_failed");
          for (const value of page.data as unknown[]) {
            if (!value || typeof value !== "object" || Array.isArray(value)) return fail("catalog_invalid_row");
            const row = value as Row;
            const identity = JSON.stringify(s.order.map(k => row[k]));
            if (s.order.some(k => typeof row[k] !== "string") || seen.has(identity)) return fail("catalog_duplicate_or_invalid_row");
            seen.add(identity); rows.push(row);
          }
        }
        data.set(s.table, rows);
      }
      if (JSON.stringify(before) !== JSON.stringify(await manifest())) return fail("catalog_changed_during_read");
      const products = data.get("gacha_products")!, byProduct = new Map(products.map(p => [p.id, { ...p, taxonomy: { series: [] as Row[], lines: [] as Row[] } }]));
      for (const role of ["series", "lines"] as const) {
        const series = role === "series", entityKey = series ? "series_id" : "category_id";
        const entities = new Map(data.get(series ? "gacha_series" : "gacha_categories")!.map(t => [t.id, { ...t, aliases: [] as Row[] }]));
        for (const alias of data.get(series ? "gacha_series_aliases" : "gacha_category_aliases")!) {
          const entity = entities.get(alias[entityKey]);
          if (!entity) return fail("catalog_alias_reference_missing");
          entity.aliases.push({ alias: alias.alias, status: alias.status });
        }
        for (const relation of data.get(series ? "gacha_product_series" : "gacha_product_categories")!) {
          const entity = entities.get(relation[entityKey]);
          if (!entity) return fail("catalog_taxonomy_reference_missing");
          const product = byProduct.get(relation.product_id);
          if (product) product.taxonomy[role].push({ ...entity, relation_type: relation.relation_type, confidence: relation.confidence, source: relation.source });
        }
      }
      return buildPriceCatalogSnapshot({ version: 1, source: "supabase_active_products", capturedAt, taxonomyCapturedAt: capturedAt, total: products.length, rows: [...byProduct.values()] });
    },
    async resolveTargets(targets: PriceResearchTarget[]) {
      const r = await client.from("shops").select("id,name,address,status").in("id", targets.map(t => t.shop.id));
      if (r.error || !Array.isArray(r.data)) return fail("target_database_read_failed");
      const excluded: { shopId: string; reason: string }[] = [];
      const active = targets.flatMap(t => {
        const row = r.data.find(s => s.id === t.shop.id);
        if (!row || row.status !== "active") { excluded.push({ shopId: t.shop.id, reason: "shop_missing_or_inactive" }); return []; }
        if (typeof row.name !== "string" || !row.name.trim() || typeof row.address !== "string" || !row.address.trim()) return fail("target_database_identity_invalid");
        return [{ ...t, shop: { id: t.shop.id, name: row.name, address: row.address } }];
      });
      if (!active.length) return fail("no_active_targets");
      return { targets: active, excluded };
    },
  };
}
