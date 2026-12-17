// @vitest-environment node
import { describe, expect, it } from "vitest";
import { discoverPlacePriceQueue, parsePlaceReviewSnapshot, type PlaceReviewSnapshot } from "../place-price-discovery";
import { parsePriceResearchTargets, parsePriceSourceQueue, type PriceResearchTarget } from "../price-source-collection";

const now = new Date("2026-11-30T03:00:00Z");
const target: PriceResearchTarget = { naverPlaceId: "123456789", region: "홍대", shop: { id: "10000000-0000-4000-a000-000000000001", name: "테스트샵 홍대점", address: "서울 마포구 양화로 188" }, aliases: ["테스트샵"], query: "테스트샵 홍대 가격" };
const review = (n = 1, date = "20261129") => ({ url: `https://blog.naver.com/test_author/${n}`, title: "주말에 다녀온 곳", publishedDate: date });
const snapshot = (): PlaceReviewSnapshot => ({ version: 1, capturedAt: "2026-11-30T02:00:00Z", places: [{ shopId: target.shop.id, placeId: target.naverPlaceId!, placeName: target.shop.name, placeAddress: "서울특별시 마포구 양화로 188 1층", sourceUrl: `https://m.place.naver.com/place/${target.naverPlaceId}/review/ugc`, reviews: [review()] }] });

describe("플레이스 연결 리뷰 목록 입력", () => {
  it("제목에 매장명이나 가격이 없어도 플레이스 ID/이름/주소가 일치하면 원문 큐를 만든다", () => {
    const result = discoverPlacePriceQueue(snapshot(), [target], () => true, now);
    expect(parsePriceSourceQueue(result.queue)).toEqual([{ ...review(), targetIds: [target.shop.id] }]);
    expect(result).toMatchObject({ searchCalls: 0, modelCalls: 0, discoveryKind: "place_review_list_import", missingTargetIds: [] });
    expect(result.placeConnections[0].places[0]).toMatchObject({ placeId: target.naverPlaceId, shopId: target.shop.id, capturedAt: snapshot().capturedAt });
  });
  it("대상 파서가 ID를 보존하고 다른 대상의 동일 플레이스 중복 매핑을 거절한다", () => {
    expect(parsePriceResearchTargets({ version: 1, targets: [target] })[0].naverPlaceId).toBe(target.naverPlaceId);
    expect(() => parsePriceResearchTargets({ version: 1, targets: [target, { ...target, shop: { ...target.shop, id: "10000000-0000-4000-a000-000000000002" } }] })).toThrow();
  });
  it("ID 부재·다른 지점·주소 변경·원본 목록 URL 위장을 거절한다", () => {
    expect(() => parsePlaceReviewSnapshot(snapshot(), [{ ...target, naverPlaceId: undefined }], now)).toThrow("naverPlaceId");
    for (const patch of [{ placeId: "999999999" }, { placeName: "다른 지점" }, { placeAddress: "서울 마포구 양화로 1880" }, { placeAddress: "부산 마포구 양화로 188" }, { sourceUrl: "https://evil.example/place/123456789/review/ugc" }, { sourceUrl: "https://m.place.naver.com/place/999999999/review/ugc" }, { sourceUrl: "https://user:pass@m.place.naver.com/place/123456789/review/ugc" }]) {
      const s = snapshot(); Object.assign(s.places[0], patch);
      expect(() => parsePlaceReviewSnapshot(s, [target], now)).toThrow();
    }
  });
  it("미수집과 정상 빈 리뷰를 구분하고 오래되거나 미래의 캡처·HTML 차단 응답을 거절한다", () => {
    for (const value of [null, "<html>서비스 이용이 제한되었습니다.</html>", { ...snapshot(), places: [] }, { ...snapshot(), capturedAt: "2026-11-28T00:00:00Z" }, { ...snapshot(), capturedAt: "2026-12-01T00:00:00Z" }]) expect(() => parsePlaceReviewSnapshot(value, [target], now)).toThrow();
    const empty = snapshot(); empty.places[0].reviews = [];
    expect(discoverPlacePriceQueue(empty, [target], () => true, now).queue).toEqual([]);
    const missing = { ...target, naverPlaceId: undefined, shop: { ...target.shop, id: "10000000-0000-4000-a000-000000000002" } };
    expect(discoverPlacePriceQueue(snapshot(), [target, missing], () => true, now).missingTargetIds).toEqual([missing.shop.id]);
  });
  it("개별 네이버 게시물·유효 게시일을 요구하고 리디렉션/목록/자격증명 URL을 제외한다", () => {
    for (const patch of [{ url: "https://evil.example/test_author/1" }, { url: "https://blog.naver.com/test_author" }, { url: "https://user:pass@blog.naver.com/test_author/1" }, { url: "https://blog.naver.com:8080/test_author/1" }, { url: "https://naver.me/redirect" }, { publishedDate: "20260230" }, { publishedDate: "20261201" }]) {
      const s = snapshot(); Object.assign(s.places[0].reviews[0], patch);
      expect(() => parsePlaceReviewSnapshot(s, [target], now)).toThrow();
    }
  });
  it("최근 14일만 최신순으로 선택하고 처리 완료 글과 중복 URL은 건너뛴다", () => {
    const s = snapshot(); s.places[0].reviews = [review(1, "20261116"), review(2, "20261115"), review(3, "20261129"), review(3, "20261129"), review(4)];
    const result = discoverPlacePriceQueue(s, [target], url => url !== review(4).url, now);
    expect(result.queue.map(r => r.url)).toEqual([review(3).url, review(1).url]);
    expect(result.processedSkipped).toBe(1); expect(result.excluded).toHaveLength(1);
  });
  it("여러 매장에 연결된 투어 글은 한 번만 읽고 모든 매장 연결을 보존한다", () => {
    const second = { ...target, region: "신촌" as const, naverPlaceId: "987654321", shop: { id: "10000000-0000-4000-a000-000000000002", name: "테스트샵 신촌점", address: "서울 서대문구 연세로 16" } };
    const s = snapshot();
    s.places[0].reviews.push(review(2));
    s.places.push({ shopId: second.shop.id, placeId: second.naverPlaceId, placeName: second.shop.name, placeAddress: second.shop.address, sourceUrl: "https://m.place.naver.com/place/987654321/review/ugc", reviews: [review(), review(3)] });
    const result = discoverPlacePriceQueue(s, [target, second], () => true, now);
    expect(result.queue).toHaveLength(3);
    expect(result.queue[0].targetIds).toEqual([target.shop.id, second.shop.id]);
    expect(result.queue[1].url).toBe(review(3).url);
    expect(result.placeConnections[0].places).toHaveLength(2);
    s.places[1].reviews[0].publishedDate = "20261128";
    expect(() => discoverPlacePriceQueue(s, [target, second], () => true, now)).toThrow();
  });
  it("캡처 목록 한도를 검증하고 출력 큐는 최대 60건이다", () => {
    const s = snapshot(); s.places[0].reviews = Array.from({ length: 100 }, (_, i) => review(i + 1));
    expect(discoverPlacePriceQueue(s, [target], () => true, now).queue).toHaveLength(60);
    s.places[0].reviews.push(review(101));
    expect(() => discoverPlacePriceQueue(s, [target], () => true, now)).toThrow();
  });
});
