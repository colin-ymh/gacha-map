// @vitest-environment node
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { createPriceImageModel, fetchPriceImage, imagePriceCandidates, normalizePriceImage, parseMachinePrices, reviewPriceImage, validJan } from "../price-image-analysis";
import { withPriceCollectionStore } from "../price-collection-store";
import { buildPriceSourceQueue, type PriceResearchTarget } from "../price-source-collection";
import { analyzePriceSource } from "../price-source-analysis";
import type { BlogCandidate } from "../discovery";

const imageUrl = "https://mblogthumb-phinf.pstatic.net/photo.jpg";
const doc = { url: "https://blog.naver.com/test_author/123", title: "홍대 가격 후기", text: "가챠샵 홍대점 서울 마포구 양화로 188\n상품 기계별 가격을 확인할 수 있는 가챠 매장입니다. 다양한 종류의 상품과 가격 안내를 확인했습니다. 가챠를 이용하기 전에 안내문을 확인하세요.", publishedAt: "2026-11-28T03:00:00Z", collectedAt: "2026-11-29T03:00:00Z", images: [imageUrl] };
const observation = { productName: "슈가버니즈 폭신폭신 메지루시 액세서리", jan: "4570118184573", priceKrw: 4000, currency: "KRW" as const, unit: "per_draw" as const, sameMachine: true, evidenceText: "같은 기계의 상품 안내와 각 4,000원 가격 표기" };
const product = { id: "20000000-0000-4000-a000-000000000001", name: observation.productName, status: "active" as const, janCodes: [observation.jan] };
const bytes = () => sharp({ create: { width: 32, height: 32, channels: 3, background: "white" } }).jpeg().toBuffer();

describe("기계 사진 판독과 근거 보호", () => {
  it("사진을 제한 크기로 정규화하고 해시를 기록한다", async () => {
    const image = await normalizePriceImage(await bytes());
    expect(image.width).toBe(32); expect(image.height).toBe(32);
    expect(image.sha256).toHaveLength(64);
    await expect(normalizePriceImage(Buffer.from("not image"))).rejects.toThrow();
    await expect(normalizePriceImage(Buffer.alloc(5_000_001))).rejects.toThrow("크기");
  });
  it("원문 밖/외부 호스트/인증 URL은 요청 전 차단한다", async () => {
    const fetcher = vi.fn();
    for (const url of ["https://evil.example/x.jpg", "https://user:pass@mblogthumb-phinf.pstatic.net/x.jpg", "http://mblogthumb-phinf.pstatic.net/x.jpg"]) {
      await expect(fetchPriceImage({ ...doc, images: [url] }, url, fetcher)).rejects.toThrow();
    }
    await expect(fetchPriceImage(doc, imageUrl + "?other", fetcher)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("HTML/리디렉션/큰 스트림을 차단하고 허용 이미지에 redirect:error를 적용한다", async () => {
    const good = vi.fn().mockResolvedValue(new Response(new Uint8Array(await bytes()), { headers: { "content-type": "image/jpeg" } }));
    await fetchPriceImage(doc, imageUrl, good);
    expect(good.mock.calls[0][1].redirect).toBe("error");
    for (const response of [new Response("login", { headers: { "content-type": "text/html" } }), new Response(null, { status: 302 }), new Response(new Uint8Array(5_000_001), { headers: { "content-type": "image/jpeg" } })]) {
      await expect(fetchPriceImage(doc, imageUrl, vi.fn().mockResolvedValue(response))).rejects.toThrow();
    }
  });
  it("JAN 체크섬과 중복 마스터를 검증하고 항상 검수 대기로 둔다", () => {
    expect(validJan(observation.jan)).toBe(true); expect(validJan("4570118184574")).toBe(false);
    const result = imagePriceCandidates([observation], [product])[0];
    expect(result.productCandidates).toEqual([{ id: product.id, name: product.name }]);
    expect(result.status).toBe("needs_review"); expect(result.reasons).toContain("manual_review_required");
    expect(imagePriceCandidates([observation], [product, { ...product, id: "duplicate" }])[0].reasons).toContain("product_missing_or_ambiguous");
    expect(imagePriceCandidates([{ ...observation, jan: "4570118184574" }], [product])[0].productCandidates).toEqual([]);
  });
  it("엔화/일반 판매/다른 기계의 가격을 보류한다", () => {
    const result = imagePriceCandidates([{ ...observation, priceKrw: null, currency: "JPY", unit: "per_piece", sameMachine: false }], [product])[0];
    expect(result.reasons).toEqual(expect.arrayContaining(["krw_price_missing", "per_draw_unit_missing", "different_or_unclear_machine"]));
    expect(() => parseMachinePrices({ version: 1, observations: [{ ...observation, priceKrw: -1 }] })).toThrow();
  });
  it("Responses API에 구조화 출력과 base64만 보내고 완료 응답/usage를 검증한다", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "completed", usage: { input_tokens: 100, output_tokens: 50 }, output: [{ type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: JSON.stringify({ version: 1, observations: [observation] }) }] }] })));
    const model = createPriceImageModel("explicit-test-model", "fake-test-key", fetcher);
    const result = await model(await normalizePriceImage(await bytes()));
    expect(result.usage).toEqual({ inputTokens: 100, outputTokens: 50 });
    const body = JSON.parse(fetcher.mock.calls[0][1].body);
    expect(body.store).toBe(false); expect(body.text.format.strict).toBe(true);
    expect(body.input[0].content[1].image_url).toMatch(/^data:image\/jpeg;base64,/);
    expect(body.input[0].content[1].image_url).not.toContain(imageUrl);
    const denied = createPriceImageModel("explicit-test-model", "fake-test-key", vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: "incomplete", output: [] }))));
    await expect(denied(await normalizePriceImage(await bytes()))).rejects.toThrow();
  });
  it("완료/실패/pending 재실행에서 사진과 모델을 다시 호출하지 않는다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gacha-price-vision-"));
    const fetcher = vi.fn().mockResolvedValue(new Response(new Uint8Array(await bytes()), { headers: { "content-type": "image/jpeg" } }));
    const analyze = vi.fn().mockResolvedValue({ observations: [observation], usage: { inputTokens: 100, outputTokens: 50 } });
    for (let i = 0; i < 2; i++) await withPriceCollectionStore(dir, async store => {
      const result = await reviewPriceImage({ store, document: doc, imageUrl, catalog: [product], model: "test", analyze, fetcher });
      expect(result.status).toBe(i ? "skipped" : "complete");
    });
    expect(fetcher).toHaveBeenCalledTimes(1); expect(analyze).toHaveBeenCalledTimes(1);
    const filename = createHash("sha256").update(JSON.stringify([doc.url, imageUrl])).digest("hex") + ".vision.json";
    const complete = await readFile(join(dir, filename), "utf8");
    for (const status of ["pending", "failed"]) {
      await writeFile(join(dir, filename), JSON.stringify({ status }));
      await withPriceCollectionStore(dir, async store => { expect((await reviewPriceImage({ store, document: doc, imageUrl, catalog: [product], model: "test", analyze, fetcher })).status).toBe("skipped"); });
    }
    expect(analyze).toHaveBeenCalledTimes(1);
    await writeFile(join(dir, filename), complete);
  });
  it("모델 실패는 실패 이력을 남기며 자동 재과금하지 않는다", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gacha-price-vision-failure-"));
    const fetcher = vi.fn().mockResolvedValue(new Response(new Uint8Array(await bytes()), { headers: { "content-type": "image/jpeg" } }));
    const analyze = vi.fn().mockRejectedValue(Error("API timeout"));
    await withPriceCollectionStore(dir, async store => { await expect(reviewPriceImage({ store, document: doc, imageUrl, catalog: [product], model: "test", analyze, fetcher })).rejects.toThrow(); });
    await withPriceCollectionStore(dir, async store => { expect((await reviewPriceImage({ store, document: doc, imageUrl, catalog: [product], model: "test", analyze, fetcher })).status).toBe("skipped"); });
    expect(analyze).toHaveBeenCalledTimes(1);
  });
});

describe("최근 글과 가챠 가격 문맥 선별", () => {
  const target: PriceResearchTarget = { region: "홍대", shop: { id: "10000000-0000-4000-a000-000000000001", name: "브라더굿즈", address: "서울 마포구 홍익로6길 30" }, aliases: ["브라더굿즈"], query: "브라더굿즈 홍대 가격" };
  const candidate = (id: string, date: string, title = "브라더굿즈 홍대 가챠 후기"): BlogCandidate => ({ url: `https://blog.naver.com/test_author/${id}`, title, publishedDate: date, snippet: "브라더굿즈", authorUrl: "test_author", collectedAt: "2026-11-29T00:00:00Z", reviewed: false });
  it("14일 이내 최신 글을 우선하고 오래된 글과 다른 지역만 다룬 제목을 제외한다", () => {
    const result = buildPriceSourceQueue([target], new Map([[target.shop.id, [candidate("1", "20261107"), candidate("2", "20261116"), candidate("3", "20261128"), candidate("4", "20261127", "신도림 브라더굿즈 투어")]]]), new Date("2026-11-29T03:00:00Z"));
    expect(result.queue.map(x => x.url.split("/").at(-1))).toEqual(["3", "2"]);
    expect(result.excluded.map(x => x.reason)).toEqual(["price_search_date_out_of_range", "other_region_in_title"]);
  });
  it("일반 굿즈 가격은 제외 사유를 남기되 명시적 1회 가격은 유지한다", () => {
    const text = doc.text + "\n피규어 19,800원 이벤트\n지류 장당 300원, 2장 500원\n누이류 900원\n가챠 봉제인형은 1회 5,000원입니다.";
    const result = analyzePriceSource({ ...doc, text }, [target], [], new Date("2026-11-29T03:00:00Z"));
    expect(result.excludedContexts).toHaveLength(3); expect(result.candidates).toHaveLength(1);
  });
  it("블로그의 빈 제로폭 문단이 상품과 가격 문맥을 끊지 않는다", () => {
    const text = doc.text + `\n${product.name}\n\u200b\n\u200b\n1회 4,000원입니다.`;
    const result = analyzePriceSource({ ...doc, text }, [target], [product], new Date("2026-11-29T03:00:00Z"));
    expect(result.candidates[0].productCandidates).toEqual([{ id: product.id, name: product.name }]);
  });
});
