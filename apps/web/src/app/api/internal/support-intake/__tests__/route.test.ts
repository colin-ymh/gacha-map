import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../route";

const { from, select, order, limit, gte, or } = vi.hoisted(() => {
  const gte = vi.fn();
  const or = vi.fn();
  const limit = vi.fn(() => ({ gte, or }));
  const order = vi.fn(() => ({ limit, order }));
  const select = vi.fn(() => ({ order }));
  const from = vi.fn(() => ({ select }));
  return { from, select, order, limit, gte, or };
});

vi.mock("@/lib/supabase/server", () => ({ createAdminClient: () => ({ from }) }));

const since = "2026-11-18T08:00:00.123456+00:00";
const id = "10000000-0000-4000-8000-000000000000";

function request(params: Record<string, string>, token = "fixture-secret") {
  return new Request(`https://example.test/api/internal/support-intake?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe("support intake feed", () => {
  it("rejects missing credentials and invalid cursor syntax before opening the database", async () => {
    vi.stubEnv("SUPPORT_INTAKE_SECRET", "");
    expect((await GET(request({ source: "report", since }))).status).toBe(401);
    vi.stubEnv("SUPPORT_INTAKE_SECRET", "fixture-secret");
    expect((await GET(request({ source: "report", since }, "wrong-credential"))).status).toBe(401);
    expect((await GET(request({ source: "report", since, afterId: "x,select.*" }))).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });

  it("returns only metadata and advances across rows sharing a timestamp", async () => {
    vi.stubEnv("SUPPORT_INTAKE_SECRET", "fixture-secret");
    or.mockResolvedValue({ data: [{ id, created_at: since, report_type: "closed", content: "private", reporter_contact: "private" }], error: null });
    const response = await GET(request({ source: "report", since, afterId: id }));
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ events: [{ id, createdAt: since, kind: "closed" }] });
    expect(from).toHaveBeenCalledWith("reports");
    expect(select).toHaveBeenCalledWith("id,created_at,report_type");
    expect(order.mock.calls).toEqual([["created_at", { ascending: true }], ["id", { ascending: true }]]);
    expect(limit).toHaveBeenCalledWith(50);
    expect(or).toHaveBeenCalledWith(`created_at.gt.${since},and(created_at.eq.${since},id.gt.${id})`);
  });

  it("includes applications at the start time and maps their type", async () => {
    vi.stubEnv("SUPPORT_INTAKE_SECRET", "fixture-secret");
    gte.mockResolvedValue({ data: [{ id, created_at: since, type: "claim_shop" }], error: null });
    const response = await GET(request({ source: "application", since }));
    expect(await response.json()).toEqual({ events: [{ id, createdAt: since, kind: "claim_shop" }] });
    expect(from).toHaveBeenCalledWith("shop_owner_applications");
    expect(gte).toHaveBeenCalledWith("created_at", since);
  });
});
