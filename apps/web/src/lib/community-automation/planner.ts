import { createHash } from "node:crypto";
import { containsProfanity } from "@gacha-map/shared";
import { REVIEW_MAX_DAYS, PRICE_MAX_DAYS, TREND_MAX_DAYS } from "./policy";

export interface Actor {
  id: string;
  nickname: string;
}

export interface AutomationConfig {
  actors: Actor[];
  limits: { reviews: number; prices: number; wishlists: number };
}

export interface PriceEvidence {
  productId: string;
  priceKrw: number;
  observedAt: string;
  evidenceText: string;
}

export interface Evidence {
  id: string;
  url: string;
  platform: "naver_blog" | "instagram" | "official";
  authorKey: string;
  publishedAt: string;
  collectedAt: string;
  shopId: string;
  productIds: string[];
  reviewed: boolean;
  shopMatchConfirmed: boolean;
  sponsored: boolean;
  // 원문을 복사한 문장이 아닌, 원문 확인 후 작성한 짧은 요약.
  summary?: string;
  prices: PriceEvidence[];
  provenance?: {
    method: "ai-checked";
    model: string;
    bodySha256: string;
    verifiedAt: string;
    extraction: unknown;
  };
}

export interface ResearchInput {
  version: 1;
  shops: { id: string; name: string; address: string }[];
  products: { id: string; name: string }[];
  sources: Evidence[];
}

export interface Action {
  id: string;
  kind: "review" | "price" | "shop_wishlist" | "product_wishlist";
  actorId: string;
  shopId?: string;
  productId?: string;
  content?: string;
  priceKrw?: number;
  sourceIds: string[];
}

export interface ActivityPlan {
  version: 1;
  generatedAt: string;
  actors: Actor[];
  limits: AutomationConfig["limits"];
  shops: ResearchInput["shops"];
  products: ResearchInput["products"];
  sources: Evidence[];
  actions: Action[];
  skipped: { sourceId: string; reason: string }[];
}

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIRST_PERSON = /다녀왔|다녀와|방문했|방문해보|가봤|가보니|뽑았|뽑아봤|구매했|샀어요|샀는데|내돈내산|제가|저는/;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function record(value: unknown): Record<string, unknown> {
  assert(value !== null && typeof value === "object" && !Array.isArray(value), "객체가 필요합니다.");
  return value as Record<string, unknown>;
}

function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function uuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function timestamp(value: unknown): number {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return NaN;
  return Date.parse(value);
}

export function parseConfig(value: unknown): AutomationConfig {
  const c = record(value);
  assert(Array.isArray(c.actors) && c.actors.length > 0 && c.actors.length <= 10, "계정은 1~10개를 지정하세요.");
  const ids = new Set<string>();
  for (const raw of c.actors) {
    const a = record(raw);
    assert(uuid(a.id) && nonempty(a.nickname), "계정 ID와 닉네임을 확인하세요.");
    assert(!ids.has(a.id), "중복 계정 ID입니다.");
    ids.add(a.id);
  }
  const limits = record(c.limits);
  for (const [key, max] of [["reviews", 10], ["prices", 10], ["wishlists", 20]] as const) {
    assert(Number.isInteger(limits[key]) && Number(limits[key]) >= 0 && Number(limits[key]) <= max, `${key} 일일 제한은 0~${max}입니다.`);
  }
  return value as AutomationConfig;
}

export function parseResearch(value: unknown): ResearchInput {
  const input = record(value);
  assert(input.version === 1, "지원하지 않는 조사 입력 버전입니다.");
  for (const key of ["shops", "products", "sources"] as const) {
    assert(Array.isArray(input[key]) && input[key].length <= 500, `${key}는 최대 500개 배열이어야 합니다.`);
  }
  for (const key of ["shops", "products"] as const) {
    const ids = new Set<string>();
    for (const raw of input[key] as unknown[]) {
      const item = record(raw);
      assert(uuid(item.id) && nonempty(item.name), `${key} ID/이름을 확인하세요.`);
      if (key === "shops") assert(nonempty(item.address), "매장 주소를 입력하세요.");
      assert(!ids.has(item.id), `${key} ID가 중복되었습니다.`);
      ids.add(item.id);
    }
  }
  const sourceIds = new Set<string>();
  for (const raw of input.sources as unknown[]) {
    const s = record(raw);
    assert(nonempty(s.id) && !sourceIds.has(s.id), "출처 ID가 없거나 중복되었습니다.");
    sourceIds.add(s.id);
    assert(nonempty(s.url) && nonempty(s.authorKey) && uuid(s.shopId), "출처 URL/작성자/매장 ID를 확인하세요.");
    assert(["naver_blog", "instagram", "official"].includes(String(s.platform)), "지원하지 않는 출처 플랫폼입니다.");
    assert(Array.isArray(s.productIds) && s.productIds.every(uuid), "상품 ID 배열을 확인하세요.");
    for (const key of ["reviewed", "shopMatchConfirmed", "sponsored"] as const) {
      assert(typeof s[key] === "boolean", `${key} 확인값이 필요합니다.`);
    }
    assert(s.summary === undefined || (nonempty(s.summary) && s.summary.length <= 180), "요약은 1~180자로 작성하세요.");
    assert(Array.isArray(s.prices) && s.prices.length <= 30, "가격 근거 배열은 최대 30개입니다.");
    for (const rawPrice of s.prices) {
      const p = record(rawPrice);
      assert(uuid(p.productId) && Number.isSafeInteger(p.priceKrw) && Number(p.priceKrw) > 0 && Number(p.priceKrw) <= 1_000_000 && nonempty(p.evidenceText), "상품별 원화 가격과 근거를 확인하세요.");
    }
  }
  return value as ResearchInput;
}

export function canonicalSourceUrl(raw: string): string {
  const url = new URL(raw);
  assert(url.protocol === "https:" && !url.username && !url.password && !url.port, "HTTPS 출처 URL만 허용합니다.");
  if (url.hostname === "m.blog.naver.com") url.hostname = "blog.naver.com";
  if (url.hostname === "blog.naver.com" && /\/PostView\.(naver|nhn)$/.test(url.pathname)) {
    const blogId = url.searchParams.get("blogId");
    const logNo = url.searchParams.get("logNo");
    assert(blogId && logNo, "네이버 게시물 식별값이 없습니다.");
    return `https://blog.naver.com/${encodeURIComponent(blogId)}/${encodeURIComponent(logNo)}`;
  }
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

function stableId(key: string): string {
  const hex = createHash("sha256").update(`gacha-community-v1:${key}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function author(s: Evidence): string {
  const u = new URL(s.url);
  // 네이버 작성자는 입력값 대신 게시물 경로로 식별한다.
  if (s.platform === "naver_blog") return `naver_blog:${u.pathname.split("/")[1].toLowerCase()}`;
  return `${s.platform}:${s.authorKey.trim().toLowerCase().replace(/^@/, "")}`;
}

function uniqueAuthors(sources: Evidence[]): number {
  return new Set(sources.filter(s => s.platform !== "official").map(author)).size;
}

function validPrice(p: PriceEvidence, s: Evidence, now: number): boolean {
  const observed = timestamp(p.observedAt);
  if (!Number.isFinite(observed) || observed > timestamp(s.publishedAt) || observed < now - PRICE_MAX_DAYS * DAY) return false;
  const text = p.evidenceText.replace(/,/g, "");
  const amounts = [...text.matchAll(/(?:₩|KRW\s*)\s*(\d+)(?![\d.])|(?<![\d.])(\d+)\s*원/g)].map(m => Number(m[1] ?? m[2]));
  return amounts.includes(p.priceKrw);
}

export function buildPlan(input: ResearchInput, config: AutomationConfig, now = new Date()): ActivityPlan {
  parseResearch(input);
  parseConfig(config);
  const current = now.getTime();
  assert(Number.isFinite(current), "실행 시각이 올바르지 않습니다.");
  const shops = new Set(input.shops.map(s => s.id));
  const products = new Set(input.products.map(p => p.id));
  const actors = [...config.actors].sort((a, b) => a.id.localeCompare(b.id));
  const plan: ActivityPlan = { version: 1, generatedAt: now.toISOString(), actors, limits: config.limits, shops: input.shops, products: input.products, sources: [], actions: [], skipped: [] };
  const urls = new Set<string>();
  for (const s of [...input.sources].sort((a, b) => a.id.localeCompare(b.id))) {
    let reason = "";
    let canonical = "";
    try {
      canonical = canonicalSourceUrl(s.url);
      const url = new URL(canonical);
      if (s.platform === "naver_blog" && !(url.hostname === "blog.naver.com" && /^\/[^/]+\/\d+$/.test(url.pathname))) reason = "네이버 개별 게시물 URL 필요";
      if (s.platform === "instagram" && !(["instagram.com", "www.instagram.com"].includes(url.hostname) && /^\/(p|reel)\/[^/]+$/.test(url.pathname))) reason = "인스타그램 개별 게시물 URL 필요";
    } catch { reason = "잘못된 출처 URL"; }
    const published = timestamp(s.publishedAt);
    const collected = timestamp(s.collectedAt);
    if (!s.reviewed || !s.shopMatchConfirmed) reason = "원문/매장 연결 미검수";
    else if (s.sponsored) reason = "광고/협찬 제외";
    else if (!shops.has(s.shopId) || s.productIds.some(id => !products.has(id))) reason = "매장/상품 목록과 불일치";
    else if (!Number.isFinite(published) || !Number.isFinite(collected) || published > collected || collected > current || published < current - REVIEW_MAX_DAYS * DAY) reason = "날짜 누락/미래/90일 초과";
    else if (urls.has(`${s.shopId}:${canonical}`)) reason = "중복 게시물";
    if (reason) { plan.skipped.push({ sourceId: s.id, reason }); continue; }
    urls.add(`${s.shopId}:${canonical}`);
    plan.sources.push({ ...s, url: canonical });
  }

  const add = (kind: Action["kind"], key: string, sources: Evidence[], fields: Partial<Action>) => {
    const id = stableId(`${kind}:${key}`);
    const actorIndex = parseInt(createHash("sha256").update(key).digest("hex").slice(0, 8), 16) % actors.length;
    plan.actions.push({ id, kind, actorId: actors[actorIndex].id, sourceIds: [...new Set(sources.map(s => s.id))].sort(), ...fields });
  };
  for (const shop of [...input.shops].sort((a, b) => a.id.localeCompare(b.id))) {
    const sources = plan.sources.filter(s => s.shopId === shop.id);
    const summaries = [...new Set(sources.filter(s => s.platform !== "official" && s.summary && !FIRST_PERSON.test(s.summary) && !containsProfanity(s.summary)).map(s => s.summary!.trim()))].slice(0, 2);
    if (summaries.length) {
      const content = summaries.join(" ");
      const used = sources.filter(s => s.summary && summaries.includes(s.summary.trim()));
      add("review", `${shop.id}:${content.replace(/\s+/g, " ")}`, used, { shopId: shop.id, content });
    }
    const recent = sources.filter(s => timestamp(s.publishedAt) >= current - TREND_MAX_DAYS * DAY);
    if (uniqueAuthors(recent) >= 3) add("shop_wishlist", shop.id, recent, { shopId: shop.id });
    for (const product of [...input.products].sort((a, b) => a.id.localeCompare(b.id))) {
      const evidence = sources.flatMap(s => s.prices.filter(p => p.productId === product.id && s.productIds.includes(p.productId) && validPrice(p, s, current)).map(p => ({ s, p })));
      const amounts = new Set(evidence.map(({ p }) => p.priceKrw));
      if (amounts.size > 1) {
        for (const { s } of evidence) plan.skipped.push({ sourceId: s.id, reason: `${product.id} 가격 충돌: 수동 확인 필요` });
      } else if (evidence.length) {
        add("price", `${shop.id}:${product.id}`, evidence.map(e => e.s), { shopId: shop.id, productId: product.id, priceKrw: evidence[0].p.priceKrw });
      }
    }
  }
  for (const product of [...input.products].sort((a, b) => a.id.localeCompare(b.id))) {
    const sources = plan.sources.filter(s => s.productIds.includes(product.id) && timestamp(s.publishedAt) >= current - TREND_MAX_DAYS * DAY);
    if (uniqueAuthors(sources) >= 3) add("product_wishlist", product.id, sources, { productId: product.id });
  }
  return plan;
}

export function koreanDayStart(now: Date): string {
  const date = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return new Date(`${date}T00:00:00+09:00`).toISOString();
}
