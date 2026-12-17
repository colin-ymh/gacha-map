// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createPriceDatabaseReader } from "../price-catalog-reader";

const project = "abcdefghijklmnopqrst", stamp = new Date(Date.now() - 1000).toISOString();
const id = (n: number) => `10000000-0000-4000-a000-${String(n).padStart(12, "0")}`;
const env = { NEXT_PUBLIC_SUPABASE_URL: `https://${project}.supabase.co`, SUPABASE_SERVICE_ROLE_KEY: "test-server-key" };
function fixture() {
  const rows: Record<string, Record<string, unknown>[]> = {
    gacha_products: [{ id: id(1), name: "Series Line", name_ko: "시리즈 라인", name_ja: null, status: "active", jan_code: null, name_parts: null }],
    gacha_series: [{ id: id(2), name_ko: "시리즈", name_ja: "Series", name_en: null, kind: "manga", status: "active", merged_into_id: null }],
    gacha_series_aliases: [{ id: id(3), series_id: id(2), alias: "별칭시리즈", status: "approved" }],
    gacha_product_series: [{ product_id: id(1), series_id: id(2), relation_type: "primary", confidence: 1, source: "canonical" }],
    gacha_categories: [{ id: id(4), name_ko: "라인", name_ja: "Line", name_en: null, status: "active", category_type: "line" }],
    gacha_category_aliases: [{ id: id(5), category_id: id(4), alias: "별칭라인", status: "approved" }],
    gacha_product_categories: [{ product_id: id(1), category_id: id(4), relation_type: "line", confidence: 1, source: "canonical" }],
    shops: [{ id: id(6), name: "현재 매장명", address: "서울 마포구 양화로 188", status: "active" }],
  };
  const manifests = new Map<string, number>();
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(init?.method ?? "GET").toBe("GET");
    const u = new URL(String(input)), table = u.pathname.split("/").at(-1)!;
    const data = rows[table]; if (!data) throw Error("unexpected table");
    const manifest = u.searchParams.get("select") === "updated_at";
    if (manifest) manifests.set(table, (manifests.get(table) ?? 0) + 1);
    const offset = Number(u.searchParams.get("offset") ?? 0), limit = Number(u.searchParams.get("limit") ?? data.length);
    const body = manifest ? data.length ? [{ updated_at: stamp }] : [] : data.slice(offset, offset + limit);
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", "Content-Range": `0-${Math.max(0, body.length - 1)}/${data.length}` } });
  });
  return { rows, manifests, fetcher };
}

it("실제 SDK의 GET만으로 전체 페이지·전후 manifest·승인 별칭·정규 관계를 가져온다", async () => {
  const f = fixture(), reader = createPriceDatabaseReader(project, env, f.fetcher);
  const s = await reader.refreshCatalog();
  expect(s.total).toBe(1); expect(s.products[0].taxonomy?.series[0].aliases).toEqual(["별칭시리즈"]);
  expect(s.products[0].taxonomy?.lines[0].id).toBe(id(4)); expect(f.manifests.get("gacha_products")).toBe(2);
  expect(reader.requests).toBe(21);
  const resolved = await reader.resolveTargets([{ region: "홍대", shop: { id: id(6), name: "이전 매장명", address: "이전 주소" }, aliases: [], query: "매장" }]);
  expect(resolved.targets[0].shop.name).toBe("현재 매장명");
});
it("프로젝트/자격증명 이름 공간을 섞지 않고 불일치 시 네트워크 전에 중단한다", () => {
  const fetcher = vi.fn();
  expect(() => createPriceDatabaseReader("zzzzzzzzzzzzzzzzzzzz", env, fetcher)).toThrow("mismatch");
  expect(() => createPriceDatabaseReader(project, { ...env, SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL }, fetcher)).toThrow("mismatch");
  expect(() => createPriceDatabaseReader(project, { NEXT_PUBLIC_SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-only" }, fetcher)).toThrow("mismatch");
  expect(() => createPriceDatabaseReader(project, { SUPABASE_URL: env.NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY: "collector-key" }, fetcher)).not.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});
it("자동 등록의 매장/기존 가격 현황도 전체 페이지와 전후 manifest를 읽는다", async () => {
  const f = fixture();
  f.rows.shop_gacha_products = [{ id: id(7), shop_id: id(6), gacha_product_id: id(1) }];
  const snapshot = await createPriceDatabaseReader(project, env, f.fetcher).registrationSnapshot();
  expect(snapshot.shops).toHaveLength(1);
  expect(snapshot.existing).toEqual([{ shopId: id(6), productId: id(1) }]);
  expect(f.manifests.get("shops")).toBe(2);
  expect(f.manifests.get("shop_gacha_products")).toBe(2);
});
it("등록 현황의 중복 ID는 쓰기 전 검증에서 중단한다", async () => {
  const f = fixture();
  f.rows.shop_gacha_products = [];
  f.rows.shops.push({ ...f.rows.shops[0] });
  await expect(createPriceDatabaseReader(project, env, f.fetcher).registrationSnapshot()).rejects.toThrow("registration_snapshot_changed");
});
it("페이지 누락·중복·수집 중 변경은 전체 스냅샷 성공으로 취급하지 않는다", async () => {
  for (const mode of ["missing", "duplicate", "changed"]) {
    const f = fixture(), base = f.fetcher;
    if (mode !== "changed") f.rows.gacha_products.push({ ...f.rows.gacha_products[0] });
    const fetcher: typeof fetch = async (input, init) => {
      const response = await base(input, init), u = new URL(String(input));
      if (u.pathname.endsWith("gacha_products")) {
        if (mode === "missing" && u.searchParams.get("select") !== "updated_at") return new Response(JSON.stringify([f.rows.gacha_products[0]]), { headers: { "Content-Type": "application/json" } });
        if (mode === "changed" && f.manifests.get("gacha_products") === 2) return new Response(JSON.stringify([{ updated_at: new Date().toISOString() }]), { headers: { "Content-Type": "application/json", "Content-Range": "0-0/2" } });
      }
      return response;
    };
    await expect(createPriceDatabaseReader(project, env, fetcher).refreshCatalog()).rejects.toThrow(mode === "missing" ? "page_missing" : mode === "duplicate" ? "duplicate" : "changed_during");
  }
});
it("DB 오류 원문에 비밀값이 있어도 정해진 실패 코드만 전달한다", async () => {
  const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ message: "private-key-must-not-escape" }), { status: 403 }));
  await expect(createPriceDatabaseReader(project, env, fetcher).refreshCatalog()).rejects.toThrow("catalog_manifest_read_failed");
});
