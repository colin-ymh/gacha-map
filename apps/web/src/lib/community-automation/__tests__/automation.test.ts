// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildPlan, canonicalSourceUrl, koreanDayStart, parseConfig, parseResearch, type AutomationConfig, type Evidence, type ResearchInput } from "../planner";
import { runPlan, type ActivityStore } from "../runner";
import { discoverBlogs, getNaverCredentials } from "../discovery";

const NOW = new Date("2026-11-20T03:00:00Z");
const SHOP = "10000000-0000-4000-a000-000000000001";
const PRODUCT = "20000000-0000-4000-a000-000000000001";
const ACTOR = "30000000-0000-4000-a000-000000000001";
const CONFIG: AutomationConfig = { actors: [{ id: ACTOR, nickname: "테스트" }], limits: { reviews: 3, prices: 3, wishlists: 5 } };

function source(index = 1, changes: Partial<Evidence> = {}): Evidence {
  return { id: `source-${index}`, url: `https://blog.naver.com/author${index}/100${index}`, platform: "naver_blog", authorKey: `author${index}`, publishedAt: "2026-11-18T08:00:00Z", collectedAt: "2026-11-19T08:00:00Z", shopId: SHOP, productIds: [PRODUCT], reviewed: true, shopMatchConfirmed: true, sponsored: false, summary: "상품별 가격을 확인할 수 있고 캐릭터별 상품이 소개되어 있습니다.", prices: [{ productId: PRODUCT, priceKrw: 5000, observedAt: "2026-11-18T07:00:00Z", evidenceText: "테스트 상품 5,000원" }], ...changes };
}

function input(sources = [source()]): ResearchInput {
  return { version: 1, shops: [{ id: SHOP, name: "테스트 매장", address: "테스트 주소" }], products: [{ id: PRODUCT, name: "테스트 상품" }], sources };
}

function store(): ActivityStore {
  return { validateActors: vi.fn().mockResolvedValue(undefined), countsSince: vi.fn().mockResolvedValue({ reviews: 0, prices: 0, wishlists: 0 }), targetIsActive: vi.fn().mockResolvedValue(true), hasRecentReview: vi.fn().mockResolvedValue(false), hasPrice: vi.fn().mockResolvedValue(false), hasWishlist: vi.fn().mockResolvedValue(false), insert: vi.fn().mockResolvedValue(true) };
}

describe("조사 근거와 실행안", () => {
  it("검수된 근거에서 리뷰·상품별 원화 가격을 만든다", () => {
    const plan = buildPlan(input(), CONFIG, NOW);
    expect(plan.actions.map(a => a.kind)).toEqual(["review", "price"]);
    expect(plan.actions.find(a => a.kind === "price")?.priceKrw).toBe(5000);
    expect(plan.sources[0].url).toBe(source().url);
  });

  it.each([
    { reviewed: false }, { shopMatchConfirmed: false }, { sponsored: true },
    { publishedAt: "2026-01-01T00:00:00Z" }, { publishedAt: "invalid" },
    { publishedAt: "2026-11-21T00:00:00Z" }, { collectedAt: "2026-11-21T00:00:00Z" },
    { publishedAt: "2026-11-18" }, { collectedAt: "2026-11-17T00:00:00Z" },
    { shopId: "10000000-0000-4000-a000-000000000099" },
    { url: "https://example.com/a" }, { url: "http://blog.naver.com/a/123" },
    { url: "https://blog.naver.com@evil.example/a/123" },
  ])("유효하지 않은 출처를 제외한다: %j", (changes) => {
    const plan = buildPlan(input([source(1, changes)]), CONFIG, NOW);
    expect(plan.actions).toEqual([]);
    expect(plan.skipped).toHaveLength(1);
  });

  it("서로 다른 비광고 작성자 3명 이상일 때만 찜 후보를 만든다", () => {
    expect(buildPlan(input([source(1), source(2)]), CONFIG, NOW).actions.filter(a => a.kind.includes("wishlist"))).toHaveLength(0);
    expect(buildPlan(input([source(1), source(2), source(3)]), CONFIG, NOW).actions.filter(a => a.kind.includes("wishlist"))).toHaveLength(2);
  });

  it("중복 게시물과 작성자 이름 조작으로 인기를 부풀리지 않는다", () => {
    const plan = buildPlan(input([
      source(1), source(2, { url: source().url + "?tracking=1", authorKey: "other" }),
      source(3, { url: "https://blog.naver.com/author1/99999", authorKey: "third" }),
    ]), CONFIG, NOW);
    expect(plan.sources).toHaveLength(2);
    expect(plan.actions.filter(a => a.kind.includes("wishlist"))).toHaveLength(0);
  });

  it("모바일과 PostView 네이버 URL을 같은 게시물로 처리한다", () => {
    expect(canonicalSourceUrl("https://m.blog.naver.com/author1/1001?x=1")).toBe(source().url);
    expect(canonicalSourceUrl("https://blog.naver.com/PostView.naver?blogId=author1&logNo=1001")).toBe(source().url);
  });

  it("원화 근거가 없거나 날짜/상품이 불일치한 가격을 제외한다", () => {
    const price = source().prices[0];
    for (const p of [
      { ...price, evidenceText: "5000엔" }, { ...price, evidenceText: "15000원" },
      { ...price, observedAt: "2026-01-01T00:00:00Z" },
      { ...price, observedAt: "2026-11-19T00:00:00Z" },
      { ...price, productId: "20000000-0000-4000-a000-000000000099" },
    ]) {
      expect(buildPlan(input([source(1, { prices: [p] })]), CONFIG, NOW).actions.some(a => a.kind === "price")).toBe(false);
    }
  });

  it("가격 충돌 시 최신값을 임의 선택하지 않는다", () => {
    const plan = buildPlan(input([source(), source(2, { prices: [{ ...source().prices[0], priceKrw: 6000, evidenceText: "6000원" }] })]), CONFIG, NOW);
    expect(plan.actions.some(a => a.kind === "price")).toBe(false);
    expect(plan.skipped.some(s => s.reason.includes("가격 충돌"))).toBe(true);
  });

  it("방문 경험을 주장하는 요약은 리뷰에 쓰지 않는다", () => {
    expect(buildPlan(input([source(1, { summary: "제가 방문했는데 좋았어요." })]), CONFIG, NOW).actions.some(a => a.kind === "review")).toBe(false);
  });

  it("동일 자료의 순서/실행일이 바뀌어도 활동 ID가 같다", () => {
    const a = buildPlan(input([source(), source(2)]), CONFIG, NOW);
    const b = buildPlan(input([source(2), source()]), CONFIG, new Date("2026-11-21T00:00:00Z"));
    expect(a.actions).toEqual(b.actions);
  });

  it("계정·입력·제한을 런타임에 검증한다", () => {
    expect(() => parseConfig({ ...CONFIG, actors: [] })).toThrow();
    expect(() => parseConfig({ ...CONFIG, actors: [CONFIG.actors[0], CONFIG.actors[0]] })).toThrow();
    expect(() => parseConfig({ ...CONFIG, limits: { ...CONFIG.limits, reviews: 100 } })).toThrow();
    expect(() => parseResearch({ ...input(), sources: [source(), source()] })).toThrow();
    expect(() => parseResearch({ ...input(), sources: [{ ...source(), reviewed: "true" }] })).toThrow();
  });

  it("한국 자정으로 일일 쿼터를 계산한다", () => {
    expect(koreanDayStart(new Date("2026-11-20T14:59:59Z"))).toBe("2026-11-19T15:00:00.000Z");
    expect(koreanDayStart(new Date("2026-11-20T15:00:00Z"))).toBe("2026-11-20T15:00:00.000Z");
  });
});

describe("자동화 실행 보호", () => {
  it("dry-run은 저장소의 읽기/쓰기 모두 호출하지 않는다", async () => {
    const db = store();
    const result = await runPlan(buildPlan(input(), CONFIG, NOW), db);
    expect(result.every(r => r.status === "planned")).toBe(true);
    for (const fn of Object.values(db)) expect(fn).not.toHaveBeenCalled();
  });

  it("계정 검증에 실패하면 쓰기 전에 중단한다", async () => {
    const db = store();
    vi.mocked(db.validateActors).mockRejectedValue(new Error("미등록 계정"));
    await expect(runPlan(buildPlan(input(), CONFIG, NOW), db, true, NOW)).rejects.toThrow("미등록");
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("기존 활동량과 한 실행 내 활동량을 합산해 제한한다", async () => {
    const db = store();
    vi.mocked(db.countsSince).mockResolvedValue({ reviews: 3, prices: 3, wishlists: 4 });
    const result = await runPlan(buildPlan(input([source(1), source(2), source(3)]), CONFIG, NOW), db, true, NOW);
    expect(result.filter(r => r.status === "inserted")).toHaveLength(1);
    expect(result.filter(r => r.reason === "일일 제한 도달")).toHaveLength(3);
  });

  it("최근 리뷰와 기존 가격·찜을 보존한다", async () => {
    const db = store();
    vi.mocked(db.hasRecentReview).mockResolvedValue(true);
    vi.mocked(db.hasPrice).mockResolvedValue(true);
    vi.mocked(db.hasWishlist).mockResolvedValue(true);
    const result = await runPlan(buildPlan(input([source(1), source(2), source(3)]), CONFIG, NOW), db, true, NOW);
    expect(result.every(r => r.status === "skipped")).toBe(true);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("비활성 대상에는 게시하지 않는다", async () => {
    const db = store();
    vi.mocked(db.targetIsActive).mockResolvedValue(false);
    await runPlan(buildPlan(input(), CONFIG, NOW), db, true, NOW);
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("저장 실패 시 뒤의 활동을 실행하지 않고 오류 원문을 노출하지 않는다", async () => {
    const db = store();
    vi.mocked(db.insert).mockRejectedValue(new Error("secret-value"));
    const result = await runPlan(buildPlan(input(), CONFIG, NOW), db, true, NOW);
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe("failed");
    expect(JSON.stringify(result)).not.toContain("secret-value");
    expect(db.insert).toHaveBeenCalledTimes(1);
  });

  it("오래된 실행안에는 쓰지 않는다", async () => {
    await expect(runPlan(buildPlan(input(), CONFIG, NOW), store(), true, new Date(NOW.getTime() + 6 * 60_000))).rejects.toThrow("다시 생성");
  });
});

describe("블로그 조사 후보 수집", () => {
  it("기존 네이버 키 쌍을 사용하고 전용 키가 있으면 우선한다", () => {
    const existing = { NAVER_CLIENT_ID: "existing-id", NAVER_CLIENT_SECRET: "existing-secret" };
    expect(getNaverCredentials(existing)).toEqual({ clientId: "existing-id", clientSecret: "existing-secret" });
    expect(getNaverCredentials({ ...existing, COMMUNITY_NAVER_CLIENT_ID: "dedicated-id", COMMUNITY_NAVER_CLIENT_SECRET: "dedicated-secret" })).toEqual({ clientId: "dedicated-id", clientSecret: "dedicated-secret" });
  });

  it("서로 다른 앱의 키가 섞이거나 일부 키가 없으면 거절한다", () => {
    expect(() => getNaverCredentials({ NAVER_CLIENT_SECRET: "secret", COMMUNITY_NAVER_CLIENT_ID: "id" })).toThrow();
    expect(() => getNaverCredentials({ NAVER_CLIENT_ID: "id" })).toThrow();
  });

  it("최신순 API 검색을 하고 모든 결과를 미검수 상태로 둔다", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ items: [{ link: source().url, title: "<b>가챠</b> 후기", description: "가격 &amp; 상품", bloggerlink: "https://blog.naver.com/author1", postdate: "20261118" }] })));
    const result = await discoverBlogs("테스트 매장", { clientId: "id", clientSecret: "secret" }, fetcher);
    const [url, options] = fetcher.mock.calls[0];
    expect(url.searchParams.get("sort")).toBe("date");
    expect(options.redirect).toBe("error");
    expect(result[0]).toMatchObject({ title: "가챠 후기", snippet: "가격 & 상품", reviewed: false });
    expect(result[0]).not.toHaveProperty("summary");
  });

  it("검색 API 권한 오류 본문을 노출하지 않는다", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("secret", { status: 403 }));
    await expect(discoverBlogs("매장", { clientId: "id", clientSecret: "secret" }, fetcher)).rejects.toThrow("HTTP 403");
  });
});
