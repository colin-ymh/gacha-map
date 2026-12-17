// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { AUTO_PRICE_DEV_REF, applyDevAutoPrices, createDevAutoPriceExecutor, devAutoPriceRpcProposalSql, devAutoPriceSql, prepareDevAutoPrices } from "../dev-price-registration";

const now = new Date("2026-12-02T03:00:00Z");
const shop = { id: "10000000-0000-4000-a000-000000000001", name: "테스트 가챠샵 홍대점", address: "서울 마포구 양화로 188", status: "active" };
const product = { id: "20000000-0000-4000-a000-000000000001", name: "고양이 피규어 3탄", status: "active" as const, seriesNames: ["고양이"] };
const target = { shop, aliases: [], region: "홍대" as const, query: "테스트 가챠샵 홍대점 가격" };
const doc = { url: "https://blog.naver.com/example_author/123", title: "테스트 후기", text: `${shop.name}\n${shop.address}\n2026년 12월 1일 방문하여 가격을 확인했습니다.\n${product.name} 1회 5,000원입니다. 여러 기계와 상품을 둘러보고 가격표를 확인한 기록입니다.`, publishedAt: "2026-12-01T08:00:00Z", collectedAt: "2026-12-02T02:00:00Z" };
const context = { catalog: [product], shops: [shop], existing: [], now };
const prepare = (d = doc, ctx = context) => prepareDevAutoPrices([d], [target], ctx);

describe("개발 가격 자동 등록", () => {
  it("원문을 재분석하여 상품·1회 가격·관찰일이 명확한 건만 승인한다", () => {
    expect(prepare().held).toEqual([]);
    expect(prepare().rows).toHaveLength(1);
    expect(prepare().rows[0]).toMatchObject({ priceKrw: 5000, shopId: shop.id, productId: product.id, observedAt: "2026-11-30T15:00:00.000Z" });
    expect(prepare().rows[0].id).toBe(prepare().rows[0].id);
  });
  it.each([
    ["단위 없음", doc.text.replace("1회 ", "")],
    ["다른 탄수", doc.text.replace(product.name, "고양이 피규어 30탄")],
    ["예정 날짜", doc.text.replace("방문하여", "방문 예정으로")],
    ["날짜 없음", doc.text.replace("2026년 12월 1일", "어제")],
    ["복수 날짜", doc.text + "\n2026년 11월 30일 방문 기록도 있습니다."],
    ["상품/금액 다른 줄", doc.text.replace(`${product.name} 1회`, `${product.name}\n1회`)],
    ["광고", doc.text + "\n원고료를 제공받았습니다."],
    ["엔화", doc.text.replace("5,000원", "500엔")],
    ["세트", doc.text.replace("1회 5,000원", "세트 1회 5,000원")],
  ])("%s는 검수로 남긴다", (_, text) => { expect(prepare({ ...doc, text }).rows).toEqual([]); });
  it("오래된 관찰일과 비활성/중복 매장은 보류한다", () => {
    expect(prepare({ ...doc, text: doc.text.replace("12월 1일", "11월 1일") }).rows).toEqual([]);
    expect(prepare(doc, { ...context, shops: [{ ...shop, status: "inactive" }] }).rows).toEqual([]);
    expect(prepare(doc, { ...context, shops: [shop, { ...shop, id: "10000000-0000-4000-a000-000000000002" }] }).rows).toEqual([]);
  });
  it("같은 상품 충돌은 모두 보류하며 실행당 최대 5개다", () => {
    const second = { ...doc, url: doc.url + "4", text: doc.text.replace("5,000", "6,000") };
    expect(prepareDevAutoPrices([doc, second], [target], context).rows).toHaveLength(0);
    const catalog = Array.from({ length: 6 }, (_, i) => ({ ...product, id: `20000000-0000-4000-a000-00000000000${i}`, name: `고양이 피규어 ${i}탄` }));
    const d = { ...doc, text: `${shop.name}\n${shop.address}\n2026년 12월 1일 방문했습니다.\n` + catalog.map(p => `${p.name} 1회 5,000원입니다.`).join("\n") };
    expect(prepareDevAutoPrices([d], [target], { ...context, catalog }).rows).toHaveLength(5);
  });
  it("SQL은 잠금/활성 상태/기존 가격을 검사하고 update/delete를 사용하지 않는다", () => {
    const sql = devAutoPriceSql(prepare());
    expect(sql).toContain("SHARE ROW EXCLUSIVE");
    expect(sql).toContain("existing_registration");
    expect(sql).toContain("'admin','unknown',NULL");
    expect(sql).not.toMatch(/\bDELETE\b|\bUPDATE\s+public/i);
  });
  it("외부 문자열의 dollar delimiter가 SQL 블록을 닫지 못한다", () => {
    const batch = prepare();
    batch.rows[0].shopName = "외부 '$gacha_auto_price$ 문구";
    expect(devAutoPriceSql(batch)).toMatch(/^DO \$gacha_auto_pricex\$/);
    expect(() => devAutoPriceSql({ ...batch, rows: Array(6).fill(batch.rows[0]) })).toThrow();
  });
  it("감사 저장 실패와 prod 실행은 SQL 호출 전에 중단한다", async () => {
    const execute = vi.fn();
    await expect(applyDevAutoPrices(prepare(), { projectRef: "llawvidldrjjqwdbgfxh", saveAudit: vi.fn(), execute })).rejects.toThrow("dev_only");
    await expect(applyDevAutoPrices(prepare(), { projectRef: AUTO_PRICE_DEV_REF, saveAudit: vi.fn().mockRejectedValue(new Error("disk")), execute })).rejects.toThrow();
    expect(execute).not.toHaveBeenCalled();
  });
  it("DB 실패와 불완전한 결과를 성공으로 저장하지 않는다", async () => {
    const saveAudit = vi.fn();
    await expect(applyDevAutoPrices(prepare(), { projectRef: AUTO_PRICE_DEV_REF, saveAudit, execute: vi.fn().mockResolvedValue([]) })).rejects.toThrow("unconfirmed");
    expect(saveAudit.mock.calls.at(-1)![0].status).toBe("failed_or_unconfirmed");
  });
  it("실행 전 pending, 결과 확인 후 completed 감사와 결과를 저장한다", async () => {
    const batch = prepare(), events: string[] = [];
    const result = [{ id: batch.rows[0].id, status: "inserted" as const, reason: null }];
    await expect(applyDevAutoPrices(batch, { projectRef: AUTO_PRICE_DEV_REF, saveAudit: async (v: unknown) => { events.push((v as { status: string }).status); }, execute: async () => { events.push("execute"); return result; } })).resolves.toEqual(result);
    expect(events).toEqual(["pending", "execute", "completed"]);
  });
  it("RPC 제안은 service_role 전용이며 권한 상승과 새 테이블이 없다", () => {
    const sql = devAutoPriceRpcProposalSql();
    expect(sql).toContain("SECURITY INVOKER");
    expect(sql).toContain("batch_limit_5");
    expect(sql).toContain("FROM PUBLIC, anon, authenticated");
    expect(sql).not.toContain("CREATE TABLE");
    expect(sql).toContain("RETURN outcome;");
  });
  it("쓰기 실행기는 dev 전용 RPC 한 곳만 호출한다", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("[]", { status: 200, headers: { "Content-Type": "application/json" } }));
    const executor = createDevAutoPriceExecutor(AUTO_PRICE_DEV_REF, { COMMUNITY_SUPABASE_URL: `https://${AUTO_PRICE_DEV_REF}.supabase.co`, COMMUNITY_SUPABASE_SERVICE_ROLE_KEY: "test-service-key" }, fetcher);
    await executor.execute("unused", prepare());
    expect(String(fetcher.mock.calls[0][0])).toBe(`https://${AUTO_PRICE_DEV_REF}.supabase.co/rest/v1/rpc/register_dev_auto_prices`);
    expect(fetcher.mock.calls[0][1]).toMatchObject({ method: "POST", redirect: "error" });
    expect(() => createDevAutoPriceExecutor("llawvidldrjjqwdbgfxh", {}, fetcher)).toThrow();
  });
});
