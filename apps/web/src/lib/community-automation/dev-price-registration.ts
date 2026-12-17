import { createHash, randomUUID } from "node:crypto";
import { analyzePriceSource } from "./price-source-analysis";
import { prepareExternalPriceRegistrations, type ReviewedExternalPrice } from "./external-price-registration";
import { sourceLines } from "./price-source-sections";
import type { SourceDocument } from "./source-reader";
import type { PriceResearchTarget } from "./price-source-collection";
import { createClient } from "@supabase/supabase-js";

export const AUTO_PRICE_DEV_REF = "epcsyfirxeqzjfnltcai";
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const compact = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type Context = Parameters<typeof prepareExternalPriceRegistrations>[1];
export interface AutoPriceRow {
  id: string; shopId: string; shopName: string; shopAddress: string; productId: string; priceKrw: number;
  observedAt: string; sourceUrl: string; publishedAt: string; bodySha256: string;
  quotes: ReviewedExternalPrice["quotes"]; observationQuote: string;
}
export interface DevPriceBatch {
  version: 1; policy: "explicit-text-v1"; projectRef: typeof AUTO_PRICE_DEV_REF; batchId: string; generatedAt: string;
  rows: AutoPriceRow[]; held: { sourceUrl: string; reason: string }[];
}

/** 사진/모델의 승인 플래그를 신뢰하지 않고 저장 본문에서 등록 조건을 재계산한다. */
export function prepareDevAutoPrices(documents: SourceDocument[], targets: PriceResearchTarget[], context: Context): DevPriceBatch {
  if (documents.length > 100) throw new Error("auto_price_document_limit");
  const held: DevPriceBatch["held"] = [], candidates: ReviewedExternalPrice[] = [];
  for (const doc of documents) {
    const analysis = analyzePriceSource(doc, targets, context.catalog, context.now);
    const lines = sourceLines(doc);
    let selected = 0;
    for (const candidate of analysis.candidates) {
      const reject = (reason: string) => held.push({ sourceUrl: doc.url, reason });
      if (analysis.sourceIssues.length || candidate.reasons.some(r => r !== "manual_review_required") || !["exact_name", "taxonomy_series_line"].includes(candidate.productMatchBasis) || candidate.amountBasis !== "explicit_krw") { reject("automatic_evidence_incomplete"); continue; }
      const target = targets.find(t => t.shop.id === candidate.shopId);
      if (!target || candidate.productCandidates.length !== 1 || candidate.amountsKrw.length !== 1 || candidate.unit !== "per_draw") { reject("automatic_identity_or_unit_ambiguous"); continue; }
      const section = doc.text.slice(candidate.section.start, candidate.section.end);
      const localLines = lines.filter(l => l.offset >= candidate.section.start && l.offset < candidate.section.end).map(l => l.text);
      const dateLines = localLines.filter(l => /방문|촬영|확인|관찰|구매/.test(l) && /\d{4}\s*(?:년|[.\-/])\s*\d{1,2}\s*(?:월|[.\-/])\s*\d{1,2}/.test(l));
      const dates = dateLines.flatMap(quote => [...quote.matchAll(/(\d{4})\s*(?:년|[.\-/])\s*(\d{1,2})\s*(?:월|[.\-/])\s*(\d{1,2})/g)].map(m => ({ date: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`, quote })));
      if (!dates.length || new Set(dates.map(d => d.date)).size !== 1 || dateLines.some(l => /예정|계획|다음|작년|지난해|내년/.test(l))) { reject("automatic_observation_ambiguous"); continue; }
      const product = candidate.productCandidates[0];
      const nameQuote = localLines.find(l => [target.shop.name, ...target.aliases].some(n => compact(l).includes(compact(n))));
      const addressQuote = localLines.find(l => l.includes(target.shop.address.split(/\s+/).slice(-2).join(" ")));
      // 상품명과 금액이 같은 문장에 있어야 한다. 인접 사진/다른 줄로 빈칸을 보충하지 않는다.
      if (!nameQuote || !addressQuote || !section.includes(candidate.priceQuote) || ![product.name, ...context.catalog.find(p => p.id === product.id)?.aliases ?? []].some(n => compact(n).length >= 7 && compact(candidate.priceQuote).includes(compact(n)))) { reject("automatic_same_line_binding_missing"); continue; }
      candidates.push({ document: doc, shopName: target.shop.name, shopAddress: target.shop.address, productId: product.id, priceKrw: candidate.amountsKrw[0],
        quotes: { shop: nameQuote, address: addressQuote, product: candidate.productLabel, price: candidate.priceQuote }, observation: dates[0],
        review: { reviewer: "automatic:explicit-text-v1", reviewedAt: context.now.toISOString(), shopConfirmed: true, productAndPriceConfirmed: true, note: "원문 동일 구간·고유 정식 상품명·명시적 1회 원화·단일 실제 관찰일 규칙 통과. 사람 검수나 모델 승인이 아님." } }); selected++;
    }
    if (!analysis.candidates.length) held.push({ sourceUrl: doc.url, reason: "no_explicit_price_candidates" });
    if (!selected && !held.some(h => h.sourceUrl === doc.url)) held.push({ sourceUrl: doc.url, reason: "automatic_evidence_incomplete" });
  }
  const prepared = prepareExternalPriceRegistrations(candidates, context);
  held.push(...prepared.held);
  const rows: AutoPriceRow[] = [];
  // 같은 매장/상품의 관찰은 실행당 1건으로 제한한다. 충돌은 기존 검증에서 제외한다.
  const seen = new Set<string>();
  for (const row of prepared.registrations) {
    if (!row.shopId || !row.observedAt) { held.push({ sourceUrl: row.sourceUrl, reason: "actual_observation_required" }); continue; }
    const key = `${row.shopId}:${row.productId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (rows.length >= 5) { held.push({ sourceUrl: row.sourceUrl, reason: "batch_limit_5" }); continue; }
    const hex = digest(`auto-price:${key}`);
    rows.push({ id: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`,
      shopId: row.shopId, shopName: row.shopName, shopAddress: row.shopAddress, productId: row.productId, priceKrw: row.priceKrw,
      observedAt: row.observedAt, sourceUrl: row.sourceUrl, publishedAt: row.publishedAt, bodySha256: row.bodySha256, quotes: row.quotes,
      observationQuote: candidates.find(c => c.productId === row.productId && c.document.url === row.sourceUrl)!.observation!.quote });
  }
  return { version: 1, policy: "explicit-text-v1", projectRef: AUTO_PRICE_DEV_REF, batchId: randomUUID(), generatedAt: context.now.toISOString(), rows, held };
}

export function devAutoPriceSql(batch: DevPriceBatch): string {
  if (batch.projectRef !== AUTO_PRICE_DEV_REF || batch.policy !== "explicit-text-v1" || batch.rows.length > 5 || !Number.isFinite(Date.parse(batch.generatedAt))
    || batch.rows.some(r => ![r.id, r.shopId, r.productId].every(id => UUID.test(id)) || !Number.isSafeInteger(r.priceKrw) || r.priceKrw < 1 || r.priceKrw > 1_000_000 || !Number.isFinite(Date.parse(r.observedAt)) || !Number.isFinite(Date.parse(r.publishedAt)))) throw new Error("auto_price_batch_invalid");
  const json = JSON.stringify(batch);
  let tag = `gacha_${digest(json).slice(0, 20)}`;
  while (json.includes(`$${tag}$`)) tag += "x";
  const body = `DECLARE b jsonb := $${tag}$${json}$${tag}$::jsonb; r jsonb; outcome jsonb := '[]'::jsonb; reason text;
BEGIN
  IF (b->>'generatedAt')::timestamptz < now() - interval '1 hour' OR (b->>'generatedAt')::timestamptz > now() + interval '1 minute' THEN RAISE EXCEPTION 'stale_batch'; END IF;
  PERFORM set_config('lock_timeout', '5s', true);
  PERFORM set_config('statement_timeout', '15s', true);
  LOCK TABLE public.shop_gacha_products IN SHARE ROW EXCLUSIVE MODE;
  FOR r IN SELECT value FROM jsonb_array_elements(b->'rows') LOOP
    reason := NULL;
    PERFORM 1 FROM public.shops WHERE id=(r->>'shopId')::uuid AND status='active' AND name=r->>'shopName' AND address=r->>'shopAddress' FOR SHARE;
    IF NOT FOUND THEN reason := 'shop_changed_or_inactive'; END IF;
    IF (SELECT count(*) FROM public.shops WHERE address=r->>'shopAddress') > 1 THEN reason := 'ambiguous_shop_address'; END IF;
    PERFORM 1 FROM public.gacha_products WHERE id=(r->>'productId')::uuid AND status='active' FOR SHARE;
    IF NOT FOUND THEN reason := 'product_changed_or_inactive'; END IF;
    IF (r->>'observedAt')::timestamptz < now()-interval '14 days' OR (r->>'observedAt')::timestamptz > (r->>'publishedAt')::timestamptz OR (r->>'publishedAt')::timestamptz > now() THEN reason := 'observation_expired_or_future'; END IF;
    IF EXISTS (SELECT 1 FROM public.shop_gacha_products WHERE shop_id=(r->>'shopId')::uuid AND gacha_product_id=(r->>'productId')::uuid) THEN reason := 'existing_registration'; END IF;
    IF reason IS NULL THEN
      INSERT INTO public.shop_gacha_products(id,shop_id,gacha_product_id,price_krw,source,availability_status,reported_by)
      VALUES((r->>'id')::uuid,(r->>'shopId')::uuid,(r->>'productId')::uuid,(r->>'priceKrw')::integer,'admin','unknown',NULL);
    END IF;
    outcome := outcome || jsonb_build_array(jsonb_build_object('id',r->>'id','status',CASE WHEN reason IS NULL THEN 'inserted' ELSE 'skipped' END,'reason',reason));
  END LOOP;
  PERFORM set_config('gachamap.auto_price_result',outcome::text,true);
END;`;
  let outer = "gacha_auto_price";
  while (body.includes(`$${outer}$`)) outer += "x";
  return `DO $${outer}$${body}$${outer}$;\nSELECT current_setting('gachamap.auto_price_result')::jsonb AS results;`;
}

/** 메인 세션이 실행 어댑터를 dev에 고정한다. 감사 저장이 끝난 뒤에만 실행한다. */
export async function applyDevAutoPrices(batch: DevPriceBatch, adapter: {
  projectRef: string; saveAudit(value: unknown): Promise<void>; execute(sql: string, batch: DevPriceBatch): Promise<{ id: string; status: "inserted" | "skipped"; reason: string | null }[]>;
}) {
  if (adapter.projectRef !== AUTO_PRICE_DEV_REF) throw new Error("auto_price_dev_only");
  const sql = devAutoPriceSql(batch);
  await adapter.saveAudit({ ...batch, status: "pending", sqlSha256: digest(sql) });
  try {
    const results = await adapter.execute(sql, batch);
    if (!Array.isArray(results) || results.length !== batch.rows.length || new Set(results.map(r => r.id)).size !== results.length || results.some(r => !batch.rows.some(b => b.id === r.id) || !["inserted", "skipped"].includes(r.status))) throw new Error("auto_price_results_unconfirmed");
    await adapter.saveAudit({ ...batch, status: "completed", results });
    return results;
  } catch {
    await adapter.saveAudit({ ...batch, status: "failed_or_unconfirmed" });
    throw new Error("auto_price_failed_or_unconfirmed");
  }
}

/** 승인 후 dev에만 설치할 RPC. 현재 스키마를 변경하는 함수가 아니라 SQL 제안 문자열이다. */
export function devAutoPriceRpcProposalSql(): string {
  const empty: DevPriceBatch = { version: 1, policy: "explicit-text-v1", projectRef: AUTO_PRICE_DEV_REF, batchId: "proposal", generatedAt: new Date().toISOString(), rows: [], held: [] };
  const sql = devAutoPriceSql(empty);
  const start = sql.indexOf("r jsonb;");
  const end = sql.indexOf("END;$gacha_auto_price$");
  if (start < 0 || end < 0) throw new Error("rpc_proposal_generation_failed");
  const body = `DECLARE ${sql.slice(start, end).replace("  IF (b->>'generatedAt')", `  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR b->>'projectRef' IS DISTINCT FROM '${AUTO_PRICE_DEV_REF}' OR b->>'policy' IS DISTINCT FROM 'explicit-text-v1' OR jsonb_typeof(b->'rows') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'invalid_dev_batch'; END IF;
  IF jsonb_array_length(b->'rows') > 5 THEN RAISE EXCEPTION 'batch_limit_5'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(b->'rows') AS x WHERE (x->>'priceKrw') IS NULL OR (x->>'priceKrw')::integer NOT BETWEEN 1 AND 1000000 OR x->>'observedAt' IS NULL OR x->>'publishedAt' IS NULL OR x->>'shopId' IS NULL OR x->>'productId' IS NULL OR x->>'id' IS NULL) THEN RAISE EXCEPTION 'invalid_price_row'; END IF;
  IF b->>'generatedAt' IS NULL THEN RAISE EXCEPTION 'missing_batch_date'; END IF;
  IF (b->>'generatedAt')`).replace("  PERFORM set_config('gachamap.auto_price_result',outcome::text,true);", "  RETURN outcome;")}END;`;
  return `CREATE FUNCTION public.register_dev_auto_prices(b jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $gacha_rpc$${body}$gacha_rpc$;
REVOKE ALL ON FUNCTION public.register_dev_auto_prices(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_dev_auto_prices(jsonb) TO service_role;`;
}

export function createDevAutoPriceExecutor(projectRef: string, env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch) {
  const dedicated = env.COMMUNITY_SUPABASE_URL !== undefined || env.COMMUNITY_SUPABASE_SERVICE_ROLE_KEY !== undefined;
  const collector = env.SUPABASE_URL !== undefined || env.SUPABASE_SECRET_KEY !== undefined;
  const rawUrl = dedicated ? env.COMMUNITY_SUPABASE_URL : collector ? env.SUPABASE_URL : env.NEXT_PUBLIC_SUPABASE_URL;
  const key = dedicated ? env.COMMUNITY_SUPABASE_SERVICE_ROLE_KEY : collector ? env.SUPABASE_SECRET_KEY : env.SUPABASE_SERVICE_ROLE_KEY;
  if (projectRef !== AUTO_PRICE_DEV_REF || rawUrl !== `https://${AUTO_PRICE_DEV_REF}.supabase.co` || !key) throw new Error("auto_price_dev_credentials_required");
  const client = createClient(rawUrl, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.href !== `${rawUrl}/rest/v1/rpc/register_dev_auto_prices` || init?.method !== "POST") throw new Error("auto_price_endpoint_blocked");
    return fetcher(input, { ...init, redirect: "error", signal: AbortSignal.timeout(20_000) });
  } } });
  return {
    projectRef,
    async execute(_sql: string, batch: DevPriceBatch) {
      const { data, error } = await client.rpc("register_dev_auto_prices", { b: batch });
      if (error) throw new Error("auto_price_rpc_failed_or_not_installed");
      return data as { id: string; status: "inserted" | "skipped"; reason: string | null }[];
    },
  };
}
