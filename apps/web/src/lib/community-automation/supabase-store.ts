import type { SupabaseClient } from "@supabase/supabase-js";
import type { Action, Actor, AutomationConfig } from "./planner";
import type { ActivityStore } from "./runner";

export function createActivityStore(client: SupabaseClient): ActivityStore {
  async function exists(table: string, filters: Record<string, string>): Promise<boolean> {
    let query = client.from(table).select("id").limit(1);
    for (const [key, value] of Object.entries(filters)) query = query.eq(key, value);
    const { data, error } = await query;
    if (error) throw new Error("대상 확인 실패");
    return !!data?.length;
  }

  return {
    async validateActors(actors: Actor[]) {
      for (const actor of actors) {
        const { data, error } = await client.auth.admin.getUserById(actor.id);
        const bannedUntil = (data.user as { banned_until?: string } | null)?.banned_until;
        if (error || !data.user || data.user.app_metadata.community_automation !== true || (bannedUntil && Date.parse(bannedUntil) > Date.now())) throw new Error("사용 가능한 내부 자동화 계정이 아닙니다.");
        const { data: profile, error: profileError } = await client.from("user_profiles").select("id, role, nickname").eq("id", actor.id).single();
        if (profileError || profile?.role !== "user" || profile.nickname !== actor.nickname) throw new Error("일반 계정 역할/닉네임을 확인하세요.");
      }
    },
    async countsSince(actorIds, since) {
      const counts: AutomationConfig["limits"] = { reviews: 0, prices: 0, wishlists: 0 };
      for (const [table, column, category] of [
        ["reviews", "user_id", "reviews"],
        ["shop_gacha_products", "reported_by", "prices"],
        ["wishlists", "user_id", "wishlists"],
        ["product_wishlists", "user_id", "wishlists"],
      ] as const) {
        const { count, error } = await client.from(table).select("id", { count: "exact", head: true }).in(column, actorIds).gte("created_at", since);
        if (error || count === null) throw new Error("일일 활동량 조회 실패");
        counts[category] += count;
      }
      return counts;
    },
    async targetIsActive(action, targets) {
      if (action.shopId) {
        const shop = targets.shops.find(s => s.id === action.shopId);
        if (!shop || !await exists("shops", { id: action.shopId, name: shop.name, address: shop.address, status: "active" })) return false;
      }
      if (action.productId) {
        const product = targets.products.find(p => p.id === action.productId);
        if (!product) return false;
        const { data, error } = await client.from("gacha_products").select("name, name_ko, name_ja, name_en").eq("id", action.productId).eq("status", "active").maybeSingle();
        if (error) throw new Error("상품 확인 실패");
        if (!data || !Object.values(data).includes(product.name)) return false;
      }
      return true;
    },
    async hasRecentReview(shopId, actorIds, since) {
      const { data, error } = await client.from("reviews").select("id").eq("shop_id", shopId).in("user_id", actorIds).gte("created_at", since).limit(1);
      if (error) throw new Error("리뷰 중복 확인 실패");
      return !!data?.length;
    },
    async hasPrice(shopId, productId) {
      return exists("shop_gacha_products", { shop_id: shopId, gacha_product_id: productId });
    },
    async hasWishlist(action, actorIds) {
      const shop = action.kind === "shop_wishlist";
      const { data, error } = await client.from(shop ? "wishlists" : "product_wishlists").select("id").eq(shop ? "shop_id" : "product_id", shop ? action.shopId : action.productId).in("user_id", actorIds).limit(1);
      if (error) throw new Error("찜 중복 확인 실패");
      return !!data?.length;
    },
    async insert(action: Action) {
      let table: string;
      let row: Record<string, unknown>;
      let conflict = "id";
      switch (action.kind) {
        case "review":
          table = "reviews";
          row = { id: action.id, user_id: action.actorId, shop_id: action.shopId, content: action.content, image_urls: [] };
          break;
        case "price":
          table = "shop_gacha_products";
          row = { id: action.id, shop_id: action.shopId, gacha_product_id: action.productId, reported_by: action.actorId, price_krw: action.priceKrw, source: "user_report", availability_status: "seen" };
          break;
        case "shop_wishlist":
          table = "wishlists";
          conflict = "user_id,shop_id";
          row = { user_id: action.actorId, shop_id: action.shopId };
          break;
        case "product_wishlist":
          table = "product_wishlists";
          conflict = "user_id,product_id";
          row = { user_id: action.actorId, product_id: action.productId };
          break;
      }
      // 가격은 어떤 기존 행도 변경하지 않는다. 동시 삽입의 unique 충돌도 건너뛴다.
      const { data, error } = action.kind === "price"
        ? await client.from(table).insert(row).select("id")
        : await client.from(table).upsert(row, { onConflict: conflict, ignoreDuplicates: true }).select("id");
      if (error?.code === "23505") return false;
      if (error) throw new Error("활동 저장 실패");
      return !!data?.length;
    },
  };
}
