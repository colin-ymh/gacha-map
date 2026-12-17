import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
const admin = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createAdminClient: () => admin() }));
const id = "03119df0-b465-4b16-b67d-ee823feca83e";
const props = { params: Promise.resolve({ id }) };
const request = () => new NextRequest(`http://localhost/api/shops/${id}/external-profiles`);
const profile = { provider: "instagram", profile_url: "https://www.instagram.com/ani_labs_official/", username: "ani_labs_official",
  display_name: null, biography: null, address: null, category: null, image_url: null, website_url: null,
  last_verified_at: "2026-12-04T00:00:00Z", is_shared: false, pending_profile: { private: true }, source_fingerprint: "private-proof" };
function client(shop: unknown = { id }, profiles: unknown = [profile], error: unknown = null) {
  const query = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: shop, error: null }) };
  return { from: vi.fn().mockReturnValue(query), rpc: vi.fn().mockResolvedValue({ data: profiles, error }) };
}
beforeEach(() => vi.clearAllMocks());
describe("GET verified shop external profiles", () => {
  it("returns public link metadata and excludes private proof even if the RPC grows", async () => {
    const db = client(); admin.mockReturnValue(db);
    const { GET } = await import("../route");
    const response = await GET(request(), props), body = await response.json();
    expect(response.status).toBe(200);
    expect(body).toMatchObject({ shop_id: id, profiles: [{ provider: "instagram", username: "ani_labs_official", is_shared: false }] });
    expect(JSON.stringify(body)).not.toContain("private");
    expect(db.rpc).toHaveBeenCalledWith("get_shop_external_profiles", { p_shop_id: id });
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
  it("returns an honest empty list when no profile has been verified", async () => {
    admin.mockReturnValue(client({ id }, [])); const { GET } = await import("../route");
    expect(await (await GET(request(), props)).json()).toEqual({ shop_id: id, profiles: [] });
  });
  it("validates identity before storage access and rejects missing/inactive shops", async () => {
    const { GET } = await import("../route");
    expect((await GET(request(), { params: Promise.resolve({ id: "bad" }) })).status).toBe(400);
    expect(admin).not.toHaveBeenCalled();
    const db = client(null); admin.mockReturnValue(db);
    expect((await GET(request(), props)).status).toBe(404); expect(db.rpc).not.toHaveBeenCalled();
  });
  it("does not disguise missing schema or unexpected rows as a successful empty result", async () => {
    const { GET } = await import("../route");
    for (const db of [client({ id }, null, { message: "private storage details" }), client({ id }, [profile, profile, profile]), client({ id }, null)]) {
      admin.mockReturnValue(db); const response = await GET(request(), props);
      expect(response.status).toBe(503); expect(JSON.stringify(await response.json())).not.toContain("private storage details");
    }
  });
});
