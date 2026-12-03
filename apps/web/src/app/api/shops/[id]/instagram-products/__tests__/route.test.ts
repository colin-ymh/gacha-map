import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const createAdminClient = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createAdminClient: () => createAdminClient() }));
const shopId = "00b06363-6e5a-46e3-befe-ba56b9af904e";
const props = { params: Promise.resolve({ id: shopId }) };
const request = (query = "") => new NextRequest(`http://localhost/api/shops/${shopId}/instagram-products${query}`);
function client(shop: unknown = { id: shopId }, shopError: unknown = null, rpcError: unknown = null) {
  const chain = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: shop, error: shopError }) };
  return { from: vi.fn().mockReturnValue(chain), rpc: vi.fn().mockResolvedValue({ data: [{ product_id: "p1", price_krw: null, price_unit: "unknown", announcement: "arrived", source_url: "https://www.instagram.com/p/ABCDE/" }], error: rpcError }) };
}
beforeEach(() => vi.clearAllMocks());

describe("GET shop Instagram announcements", () => {
  it("returns provenance and unknown prices without declaring current stock", async () => {
    const db = client(); createAdminClient.mockReturnValue(db);
    const { GET } = await import("../route");
    const response = await GET(request(), props);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ shop_id: shopId, source: "instagram_announcement", is_realtime_stock: false, max_age_days: 14, offers: [{ price_krw: null, price_unit: "unknown" }] });
    expect(db.rpc).toHaveBeenCalledWith("get_shop_instagram_offers", { p_shop_id: shopId, p_limit: 20 });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it.each(["?limit=0", "?limit=51", "?limit=1.5", "?limit=NaN", "?limit="])("rejects invalid limits before database access: %s", async (query) => {
    const { GET } = await import("../route");
    expect((await GET(request(query), props)).status).toBe(400);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("rejects invalid IDs and inactive/missing shops", async () => {
    const { GET } = await import("../route");
    expect((await GET(request(), { params: Promise.resolve({ id: "bad" }) })).status).toBe(400);
    const db = client(null); createAdminClient.mockReturnValue(db);
    expect((await GET(request(), props)).status).toBe(404);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it("returns 503 for missing schema or storage failures without exposing internal errors", async () => {
    const db = client({ id: shopId }, null, { message: "private database details", code: "PGRST202" });
    createAdminClient.mockReturnValue(db);
    const { GET } = await import("../route");
    const response = await GET(request(), props);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("private database details");
    createAdminClient.mockReturnValue(client(null, { message: "error" }));
    expect((await GET(request(), props)).status).toBe(503);
  });
});
