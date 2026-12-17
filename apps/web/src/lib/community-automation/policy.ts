export const RESEARCH_POLICY_VERSION = "evidence-v2.2-20261124";
export const DAY_MS = 86_400_000;
export const REVIEW_MAX_DAYS = 90;
export const PRICE_MAX_DAYS = 14;
export const TREND_MAX_DAYS = 30;

export function advertisementStatus(text: string): "disclosed" | "not_detected" | "unclear" {
  const lines = text.split(/\n|(?<=[.!?])\s+/);
  let uncertain = false;
  for (const line of lines) {
    if (!/원고료|수수료|협찬|제공\s*받|제공받|체험단|유료\s*광고|파트너스/.test(line)) continue;
    if (/협찬\s*(?:이|은|는)?\s*(?:아니|아닙)|제공\s*받지\s*않|(?:원고료|수수료)\s*(?:가|는|도)?\s*없|대가.{0,8}받지\s*않|본\s*매장과\s*무관/.test(line)) { uncertain = true; continue; }
    if (/소정의\s*(?:원고료|수수료|대가)|제공\s*받|제공받|체험단|유료\s*광고|파트너스\s*활동|협찬\s*(?:받|으로|리뷰|후기)/.test(line)) return "disclosed";
    uncertain = true;
  }
  return uncertain ? "unclear" : "not_detected";
}
