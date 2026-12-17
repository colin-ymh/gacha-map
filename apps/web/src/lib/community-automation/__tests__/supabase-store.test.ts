// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createActivityStore } from "../supabase-store";
import type { Action } from "../planner";

const actor = { id: "30000000-0000-4000-a000-000000000001", nickname: "테스트" };
const action: Action = { id: "40000000-0000-4000-a000-000000000001", kind: "review", actorId: actor.id, shopId: "10000000-0000-4000-a000-000000000001", content: "검수된 요약", sourceIds: ["s1"] };

function fakeClient(options: { metadata?: boolean; role?: string; error?: { code: string }; bannedUntil?: string } = {}) {
  const result = { data: [{ id: action.id }], error: options.error ?? null, count: 2 };
  const query = {
    select: vi.fn(), eq: vi.fn(), in: vi.fn(), gte: vi.fn(), limit: vi.fn(),
    insert: vi.fn(), upsert: vi.fn(),
    single: vi.fn().mockResolvedValue({ data: { ...actor, role: options.role ?? "user" }, error: null }),
    maybeSingle: vi.fn().mockResolvedValue({ data: { name: "상품", name_ko: "상품 한국어" }, error: null }),
    then: (resolve: (value: typeof result) => unknown) => Promise.resolve(resolve(result)),
  };
  for (const key of ["select", "eq", "in", "gte", "limit", "insert", "upsert"] as const) query[key].mockReturnValue(query);
  const client = {
    from: vi.fn().mockReturnValue(query),
    auth: { admin: { getUserById: vi.fn().mockResolvedValue({ data: { user: { app_metadata: { community_automation: options.metadata ?? true }, banned_until: options.bannedUntil } }, error: null }) } },
  };
  return { client, query, store: createActivityStore(client as unknown as SupabaseClient) };
}

describe("Supabase 자동화 저장 계약", () => {
  it("서버 메타데이터와 일반 사용자 역할을 모두 요구한다", async () => {
    await expect(fakeClient().store.validateActors([actor])).resolves.toBeUndefined();
    await expect(fakeClient({ metadata: false }).store.validateActors([actor])).rejects.toThrow();
    await expect(fakeClient({ role: "admin" }).store.validateActors([actor])).rejects.toThrow();
    await expect(fakeClient({ bannedUntil: "2999-01-01T00:00:00Z" }).store.validateActors([actor])).rejects.toThrow();
  });

  it("리뷰는 고정 ID로 삽입하고 중복 내용은 갱신하지 않는다", async () => {
    const { store, client, query } = fakeClient();
    await expect(store.insert(action)).resolves.toBe(true);
    expect(client.from).toHaveBeenCalledWith("reviews");
    expect(query.upsert).toHaveBeenCalledWith({ id: action.id, user_id: actor.id, shop_id: action.shopId, content: action.content, image_urls: [] }, { onConflict: "id", ignoreDuplicates: true });
  });

  it("가격은 upsert 없이 user_report/seen으로만 삽입한다", async () => {
    const { store, client, query } = fakeClient();
    await store.insert({ ...action, kind: "price", productId: "p1", priceKrw: 5000 });
    expect(client.from).toHaveBeenCalledWith("shop_gacha_products");
    expect(query.insert).toHaveBeenCalledWith(expect.objectContaining({ source: "user_report", availability_status: "seen", price_krw: 5000, reported_by: actor.id }));
    expect(query.upsert).not.toHaveBeenCalled();
  });

  it.each(["shop_wishlist", "product_wishlist"] as const)("찜은 기존 사용자·대상 unique 제약으로 중복을 무시한다: %s", async kind => {
    const { store, query } = fakeClient();
    await store.insert({ ...action, kind, productId: "p1" });
    expect(query.upsert.mock.calls[0][1]).toEqual({ onConflict: kind === "shop_wishlist" ? "user_id,shop_id" : "user_id,product_id", ignoreDuplicates: true });
  });

  it("unique 충돌은 건너뛰고 다른 DB 오류는 실패로 처리한다", async () => {
    await expect(fakeClient({ error: { code: "23505" } }).store.insert(action)).resolves.toBe(false);
    await expect(fakeClient({ error: { code: "42501" } }).store.insert(action)).rejects.toThrow();
  });

  it("당일 매장/상품 찜을 합산한다", async () => {
    const { store, query } = fakeClient();
    expect(await store.countsSince([actor.id], "2026-11-19T15:00:00Z")).toEqual({ reviews: 2, prices: 2, wishlists: 4 });
    expect(query.gte).toHaveBeenCalledWith("created_at", "2026-11-19T15:00:00Z");
  });

  it("조사 입력의 매장 이름·주소를 DB 필터에 포함한다", async () => {
    const { store, query } = fakeClient();
    const targets = { shops: [{ id: action.shopId!, name: "매장", address: "주소" }], products: [] };
    await expect(store.targetIsActive(action, targets)).resolves.toBe(true);
    expect(query.eq).toHaveBeenCalledWith("name", "매장");
    expect(query.eq).toHaveBeenCalledWith("address", "주소");
    await expect(store.targetIsActive(action, { shops: [], products: [] })).resolves.toBe(false);
  });
});
