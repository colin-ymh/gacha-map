// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { buildPlan, parseResearch } from "../planner";
import { parseExtraction, parseResearchRequest, researchSources, validateExtraction, type Extraction, type ResearchModel, type ResearchRequest, type ResearchTarget } from "../research";
import { createNaverReader, normalizePublicationDate, parseNaverArticle, robotsPolicy, type SourceDocument } from "../source-reader";

const NOW = new Date("2026-11-20T03:00:00Z");
const URL = "https://blog.naver.com/example_author/123456789";
const target: ResearchTarget = {
  shop: { id: "10000000-0000-4000-a000-000000000001", name: "캡슐가게 홍대점", address: "서울특별시 마포구 양화로 188" },
  products: [{ id: "20000000-0000-4000-a000-000000000001", name: "고양이 피규어 3탄" }], urls: [URL],
};
const productId = target.products[0].id;
const BODY = "캡슐가게 홍대점은 서울 마포구 양화로 188에 있습니다. 2026년 11월 18일 방문 기록입니다. 고양이 피규어 3탄은 5,000원으로 적혀 있습니다. 상품별 가격표가 부착되어 있어 구입 전에 금액을 확인할 수 있습니다. 캐릭터별로 다양한 기계가 배치되어 있습니다.";
const doc: SourceDocument = { url: URL, title: "캡슐가게 홍대점 방문 기록", text: BODY, publishedAt: "2026-11-19T03:00:00Z", collectedAt: "2026-11-20T02:00:00Z" };
const extraction: Extraction = {
  shopNameQuote: "캡슐가게 홍대점", addressQuote: "서울 마포구 양화로 188", sponsored: false,
  summary: "상품별 가격표가 있어 금액 확인에 참고할 수 있습니다.",
  summaryQuote: "상품별 가격표가 부착되어 있어 구입 전에 금액을 확인할 수 있습니다.",
  products: [{ productId, nameQuote: "고양이 피규어 3탄" }],
  prices: [{ productId, amountKrw: 5000, quote: "고양이 피규어 3탄은 5,000원으로 적혀 있습니다.", observedDate: "2026-11-18", dateQuote: "2026년 11월 18일 방문 기록입니다." }],
};
const request: ResearchRequest = { version: 1, maxDocuments: 5, targets: [target] };

function model(): ResearchModel {
  return { name: "test-model", extract: vi.fn().mockResolvedValue(structuredClone(extraction)), verify: vi.fn().mockResolvedValue({ supported: true, sponsored: false, reason: "근거 있음" }) };
}

function html(text = BODY): string {
  return `<html><head><meta property="og:title" content="홍대 가챠 후기"><meta property="article:published_time" content="2026-11-19T12:00:00+09:00"></head><body><div>메뉴의 잘못된 100원</div><div class="se-main-container"><div class="se-component"><p>${text}</p><p>캐릭터 &amp; 상품</p></div></div><script>잘못된 가격 900원</script><footer>댓글 800원</footer></body></html>`;
}

describe("원문 본문 수집", () => {
  it("메뉴/스크립트/댓글을 제외하고 본문과 실제 메타 날짜를 추출한다", () => {
    const result = parseNaverArticle(URL, html(), doc.collectedAt);
    expect(result.text).toContain(BODY);
    expect(result.text).toContain("캐릭터 & 상품");
    expect(result.text).not.toMatch(/100원|900원|800원/);
    expect(Date.parse(result.publishedAt)).toBe(Date.parse(doc.publishedAt));
  });

  it("한국 시간의 발행일을 해석하고 잘못된 날짜는 거절한다", () => {
    expect(normalizePublicationDate("2026. 11. 18. 12:23")).toBe("2026-11-18T03:23:00.000Z");
    expect(normalizePublicationDate("2026-11-18")).toBe("2026-11-17T15:00:00.000Z");
    expect(() => normalizePublicationDate("2026-02-30")).toThrow();
  });

  it("잘린 본문, 날짜 누락, 다른 호스트, 지나치게 큰 HTML을 거절한다", () => {
    expect(() => parseNaverArticle(URL, html().replace(/<\/div>/g, ""))).toThrow();
    expect(() => parseNaverArticle(URL, html().replace(/<meta property="article:published_time"[^>]*>/, ""))).toThrow();
    expect(() => parseNaverArticle("https://blog.naver.com.evil.example/a/123", html())).toThrow();
    expect(() => parseNaverArticle(URL, "x".repeat(1_000_001))).toThrow();
    expect(() => parseNaverArticle(URL, html().replace("<head>", '<head><meta property="og:url" content="https://blog.naver.com/other/321">'))).toThrow();
  });

  it("robots 차단 시 본문을 요청하지 않는다", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response("User-agent: *\nDisallow: /"));
    await expect(createNaverReader(fetcher)(URL)).rejects.toThrow("robots");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("robots 확인 실패/로그인 리디렉션을 허용하지 않는다", async () => {
    const failed = vi.fn().mockResolvedValue(new Response("", { status: 503 }));
    await expect(createNaverReader(failed)(URL)).rejects.toThrow("robots");
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("User-agent: *\nAllow: /"))
      .mockResolvedValueOnce(new Response("", { status: 302, headers: { location: "https://evil.example" } }));
    await expect(createNaverReader(fetcher)(URL)).rejects.toThrow();
    expect(fetcher.mock.calls.every(([, options]) => options.redirect === "error")).toBe(true);
  });

  it("응답 본문이 크면 스트림을 중단한다", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("User-agent: *\nAllow: /"))
      .mockResolvedValueOnce(new Response("x".repeat(1_000_001), { headers: { "content-type": "text/html" } }));
    await expect(createNaverReader(fetcher)(URL)).rejects.toThrow("크기");
  });

  it("robots를 캐시하고 수집 간격과 식별용 User-Agent를 적용한다", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response("User-agent: *\nAllow: /\nCrawl-delay: 2"))
      .mockImplementation(async () => new Response(html(), { headers: { "content-type": "text/html" } }));
    const wait = vi.fn().mockResolvedValue(undefined);
    const read = createNaverReader(fetcher, wait);
    await read(URL);
    await read(URL.replace("123456789", "123456780"));
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[1][1].headers["User-Agent"]).toBe("GachaMapResearch/1.0");
  });

  it("robots 그룹·가장 구체적인 경로·동일 길이 Allow 우선을 처리한다", () => {
    expect(robotsPolicy("User-agent: *\nDisallow: /\nAllow: /public/", "/public/123").allowed).toBe(true);
    expect(robotsPolicy("User-agent: *\nDisallow: /\nUser-agent: GachaMapResearch\nAllow: /", "/x").allowed).toBe(true);
    expect(robotsPolicy("User-agent: *\nDisallow: /a*\nAllow: /a*", "/abc").allowed).toBe(true);
    expect(robotsPolicy("User-agent: *\nDisallow: /a$", "/abc").allowed).toBe(true);
    expect(() => robotsPolicy("<html>로그인 페이지</html>", "/x")).toThrow();
  });
});

describe("AI 추출 결과와 원문 대조", () => {
  it("정확한 이름/주소/상품/가격/관찰일의 근거를 채택한다", () => {
    expect(validateExtraction(doc, target, extraction, NOW)).toBeNull();
  });

  it.each([
    { shopNameQuote: "다른 가게" }, { addressQuote: "서울 마포구 양화로 1888" },
    { sponsored: true }, { summaryQuote: "원문에 없는 친절한 직원" },
    { summary: "제가 방문했는데 좋았어요." },
  ])("매장/주소/광고/리뷰 근거 오류를 거절한다: %j", changes => {
    expect(validateExtraction(doc, target, { ...extraction, ...changes }, NOW)).not.toBeNull();
  });

  it("188번지와 1888번지, 188-1번지를 구분한다", () => {
    for (const address of ["양화로 1888", "양화로 188-1"]) {
      expect(validateExtraction({ ...doc, text: BODY.replace("양화로 188", address) }, target, { ...extraction, addressQuote: `서울 마포구 ${address}` }, NOW)).toBe("매장 주소 근거 불일치");
    }
  });

  it("도로명·건물번호가 같아도 다른 지역은 거절한다", () => {
    const changed = { ...doc, text: BODY.replace("서울 마포구", "부산 중구") };
    expect(validateExtraction(changed, target, { ...extraction, addressQuote: "부산 중구 양화로 188" }, NOW)).toBe("매장 주소 근거 불일치");
  });

  it.each([
    { amountKrw: 6000 }, { quote: "다른 상품 5,000원" },
    { quote: "고양이 피규어 3탄은 5000엔" },
    { observedDate: "2026-11-19" }, { dateQuote: "게시일을 방문일로 간주" },
    { productId: "없는상품" },
  ])("가격·통화·날짜·상품 오류를 거절한다: %j", changes => {
    expect(validateExtraction(doc, target, { ...extraction, prices: [{ ...extraction.prices[0], ...changes }] }, NOW)).not.toBeNull();
  });

  it("빈 방문일/요약 형식 오류를 거절한다", () => {
    expect(() => parseExtraction({ ...extraction, prices: [{ ...extraction.prices[0], observedDate: null }] })).toThrow();
    expect(() => parseExtraction({ ...extraction, summary: "x".repeat(181) })).toThrow();
  });

  it("누락된 인용은 유효한 추출 응답으로 읽되 근거 부족으로 제외한다", () => {
    const missingShop = parseExtraction({ ...extraction, shopNameQuote: "" });
    expect(validateExtraction(doc, target, missingShop, NOW)).toBe("매장 이름 근거 불일치");
    const missingAddress = parseExtraction({ ...extraction, addressQuote: "" });
    expect(validateExtraction(doc, target, missingAddress, NOW)).toBe("매장 주소 근거 불일치");
    expect(() => parseExtraction({ ...extraction, addressQuote: null })).toThrow();
  });

  it("한 가격 인용에 다른 금액이 섞여 있으면 거절한다", () => {
    const quote = "고양이 피규어 3탄은 5,000원, 다른 상품은 6,000원입니다.";
    expect(validateExtraction({ ...doc, text: BODY + quote }, target, { ...extraction, prices: [{ ...extraction.prices[0], quote }] }, NOW)).toBe("원화 금액 근거 불일치");
  });
});

describe("검색 → 원문 → 추출 → 검증 → 실행 입력", () => {
  function deps() {
    return { search: vi.fn().mockResolvedValue([]), read: vi.fn().mockResolvedValue(doc), model: model(), now: () => NOW };
  }

  it("성공 출처에 원문 해시/인용을 보존하고 기존 실행안으로 연결한다", async () => {
    const dependencies = deps();
    const result = await researchSources(request, dependencies);
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].provenance).toMatchObject({ method: "ai-checked", model: "test-model", extraction });
    expect(result.sources[0].provenance?.bodySha256).toHaveLength(64);
    expect(result.research.modelCalls).toBe(2);
    expect(() => parseResearch(result)).not.toThrow();
    expect(buildPlan(result, { actors: [{ id: "30000000-0000-4000-a000-000000000001", nickname: "테스트" }], limits: { reviews: 3, prices: 3, wishlists: 5 } }, NOW).actions.map(a => a.kind)).toEqual(["review", "price"]);
  });

  it("HTML 파싱부터 AI 검증과 기존 실행안까지 연결한다", async () => {
    const dependencies = deps();
    dependencies.read.mockResolvedValue(parseNaverArticle(URL, html(), doc.collectedAt));
    const result = await researchSources(request, dependencies);
    expect(result.sources[0].prices[0].priceKrw).toBe(5000);
    expect(result.sources[0].summary).toBe(extraction.summary);
  });

  it("작성자가 달라도 복제된 본문은 독립 반응으로 세지 않는다", async () => {
    const dependencies = deps();
    dependencies.read.mockImplementation(async url => ({ ...doc, url }));
    const result = await researchSources({ ...request, targets: [{ ...target, urls: [URL, "https://blog.naver.com/other/234"] }] }, dependencies);
    expect(result.sources).toHaveLength(1);
    expect(result.research.audits[1].reason).toBe("동일 본문 중복");
    expect(result.research.modelCalls).toBe(2);
  });

  it("별도 검증이 거절하면 reviewed를 true로 만들지 않는다", async () => {
    const dependencies = deps();
    vi.mocked(dependencies.model.verify).mockResolvedValue({ supported: false, sponsored: false, reason: "근거 부족" });
    const result = await researchSources(request, dependencies);
    expect(result.sources).toEqual([]);
    expect(result.research.audits[0].status).toBe("rejected");
  });

  it("근거 불일치는 검증 호출 전에 거절한다", async () => {
    const dependencies = deps();
    vi.mocked(dependencies.model.extract).mockResolvedValue({ ...extraction, addressQuote: "없는 주소" });
    const result = await researchSources(request, dependencies);
    expect(dependencies.model.verify).not.toHaveBeenCalled();
    expect(result.sources).toEqual([]);
  });

  it("빈 주소 근거는 공급자 오류가 아니라 rejected로 기록한다", async () => {
    const dependencies = deps();
    vi.mocked(dependencies.model.extract).mockResolvedValue({ ...extraction, addressQuote: "" });
    const result = await researchSources(request, dependencies);
    expect(result.sources).toEqual([]);
    expect(result.research.audits[0]).toMatchObject({ status: "rejected", reason: "매장 주소 근거 불일치" });
    expect(dependencies.model.verify).not.toHaveBeenCalled();
  });

  it("광고·오래된 자료는 AI 호출 없이 제외한다", async () => {
    for (const changes of [{ text: BODY + " 제품을 제공받았습니다." }, { publishedAt: "2026-01-01T00:00:00Z" }]) {
      const dependencies = deps();
      dependencies.read.mockResolvedValue({ ...doc, ...changes });
      const result = await researchSources(request, dependencies);
      expect(result.sources).toEqual([]);
      expect(dependencies.model.extract).not.toHaveBeenCalled();
    }
  });

  it("중복 URL은 한 번만 조사하고 원문/모델 호출 예산을 지킨다", async () => {
    const dependencies = deps();
    const result = await researchSources({ ...request, maxDocuments: 1, targets: [{ ...target, urls: [URL, URL + "?tracking=1", URL.replace("123456789", "222")] }] }, dependencies);
    expect(dependencies.read).toHaveBeenCalledTimes(1);
    expect(result.research.modelCalls).toBe(2);
  });

  it("원문 접근 실패 시 검색 스니펫으로 대체하지 않는다", async () => {
    const dependencies = deps();
    dependencies.read.mockRejectedValue(new Error("private token"));
    const result = await researchSources(request, dependencies);
    expect(result.sources).toEqual([]);
    expect(dependencies.model.extract).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain("private token");
  });

  it("명시 URL이 없으면 정확한 매장명/지역으로 검색한다", async () => {
    const dependencies = deps();
    await researchSources({ ...request, targets: [{ ...target, urls: undefined }] }, dependencies);
    expect(dependencies.search).toHaveBeenCalledWith(expect.stringContaining("캡슐가게 홍대점 서울특별시 마포구"), "sim");
    expect(dependencies.search).toHaveBeenCalledWith(expect.stringContaining("캡슐가게 홍대점 서울특별시 마포구"), "date");
  });

  it("검색 실패와 잘못된 AI 응답을 출처별 실패로 남긴다", async () => {
    const dependencies = deps();
    dependencies.search.mockRejectedValue(new Error("secret"));
    const failed = await researchSources({ ...request, targets: [{ ...target, urls: undefined }] }, dependencies);
    expect(failed.research.audits[0].status).toBe("failed");
    vi.mocked(dependencies.model.extract).mockResolvedValue({ bad: true });
    const invalid = await researchSources(request, dependencies);
    expect(invalid.sources).toEqual([]);
    expect(invalid.research.audits[0].reason).toContain("추출");
  });

  it("입력 예산과 URL/별칭을 검증한다", () => {
    expect(() => parseResearchRequest({ ...request, maxDocuments: 100 })).toThrow();
    expect(() => parseResearchRequest({ ...request, targets: [{ ...target, urls: ["http://127.0.0.1/"] }] })).toThrow();
    expect(() => parseResearchRequest({ ...request, targets: [{ ...target, productAliases: { unknown: ["임의상품"] } }] })).toThrow();
    const products = Array.from({ length: 31 }, (_, i) => ({ id: `20000000-0000-4000-a000-${String(i).padStart(12, "0")}`, name: `상품 ${i}` }));
    expect(() => parseResearchRequest({ ...request, targets: [{ ...target, products }] })).toThrow("30개");
  });
});
