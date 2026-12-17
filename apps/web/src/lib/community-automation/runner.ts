import type { Action, ActivityPlan, Actor, AutomationConfig } from "./planner";
import { koreanDayStart } from "./planner";

export interface ActivityStore {
  validateActors(actors: Actor[]): Promise<void>;
  countsSince(actorIds: string[], since: string): Promise<AutomationConfig["limits"]>;
  targetIsActive(action: Action, targets: Pick<ActivityPlan, "shops" | "products">): Promise<boolean>;
  hasRecentReview(shopId: string, actorIds: string[], since: string): Promise<boolean>;
  hasPrice(shopId: string, productId: string): Promise<boolean>;
  hasWishlist(action: Action, actorIds: string[]): Promise<boolean>;
  insert(action: Action): Promise<boolean>;
}

export interface ActionResult {
  id: string;
  status: "planned" | "inserted" | "skipped" | "failed";
  reason?: string;
}

export async function runPlan(plan: ActivityPlan, store: ActivityStore, apply = false, now = new Date()): Promise<ActionResult[]> {
  if (!apply) return plan.actions.map(a => ({ id: a.id, status: "planned" }));
  const age = now.getTime() - Date.parse(plan.generatedAt);
  if (!Number.isFinite(age) || age < 0 || age > 5 * 60_000) throw new Error("실행안은 원본 입력에서 다시 생성해야 합니다.");
  await store.validateActors(plan.actors);
  const actorIds = plan.actors.map(a => a.id);
  const counts = await store.countsSince(actorIds, koreanDayStart(now));
  const results: ActionResult[] = [];
  for (const action of plan.actions) {
    const category = action.kind === "review" ? "reviews" : action.kind === "price" ? "prices" : "wishlists";
    try {
      if (!actorIds.includes(action.actorId)) throw new Error("허용 명단에 없는 계정입니다.");
      let reason: string | undefined;
      if (counts[category] >= plan.limits[category]) reason = "일일 제한 도달";
      else if (!(await store.targetIsActive(action, plan))) reason = "비활성/존재하지 않거나 조사 정보와 다른 대상";
      else if (action.kind === "review" && await store.hasRecentReview(action.shopId!, actorIds, new Date(now.getTime() - 7 * 86_400_000).toISOString())) reason = "최근 7일 이내 자동화 리뷰 존재";
      else if (action.kind === "price" && await store.hasPrice(action.shopId!, action.productId!)) reason = "기존 매장·상품 제보 보존";
      else if ((action.kind === "shop_wishlist" || action.kind === "product_wishlist") && await store.hasWishlist(action, actorIds)) reason = "자동화 계정의 기존 찜 존재";
      if (reason) { results.push({ id: action.id, status: "skipped", reason }); continue; }
      const inserted = await store.insert(action);
      if (inserted) counts[category] += 1;
      results.push({ id: action.id, status: inserted ? "inserted" : "skipped", reason: inserted ? undefined : "이미 반영된 활동" });
    } catch {
      // 서비스 응답에 키/개인정보가 포함될 가능성이 있어 원문 오류는 출력하지 않는다.
      results.push({ id: action.id, status: "failed", reason: "저장소 처리 실패: 후속 실행 중단" });
      break;
    }
  }
  return results;
}
