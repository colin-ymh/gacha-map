// @vitest-environment node
import { expect, it } from "vitest";
import { parseNaverArticle } from "../source-reader";

const url = "https://blog.naver.com/test_author/123";
const collectedAt = "2026-11-30T00:00:00Z";
const epoch = Date.parse("2026-11-29T14:30:02.037Z");
const body = "실제 모바일 원문 형식에서 사용하는 상대 시각과 지도 링크 형식의 회귀 자료입니다. 다양한 캡슐토이 상품과 가격표를 확인할 수 있으며, 지도에는 해당 지점의 이름과 주소가 함께 기록되어 있습니다.";
const html = (property: string, map = "") => `<meta property="og:title" content="가격 후기"><div id="_post_property" addDate="${property}"></div><p class="blog_date"><span class="txt">11시간 전</span></p><div class="se-main-container"><p>${body}</p>${map}</div>`;

it("모바일 상대 발행 시각을 추정하지 않고 게시물의 정확한 addDate로 읽는다", () => {
  expect(parseNaverArticle(url, html(String(epoch)), collectedAt).publishedAt).toBe("2026-11-29T14:30:02.037Z");
});
it("부정확한 addDate·미래 메타·본문 속 임의 시각은 발행일로 사용하지 않는다", () => {
  for (const value of ["", "1", "not-a-date", String(Date.parse("2026-12-01T00:00:00Z"))]) expect(() => parseNaverArticle(url, html(value), collectedAt)).toThrow("발행");
  expect(() => parseNaverArticle(url, html("").replace('id="_post_property"', 'id="other"') + `<div addDate="${epoch}"></div>`, collectedAt)).toThrow("발행");
});
it("이미 정확한 발행 메타가 있으면 addDate로 바꾸지 않는다", () => {
  expect(parseNaverArticle(url, `<meta property="article:published_time" content="2026-11-28T00:00:00Z">${html(String(epoch))}`, collectedAt).publishedAt).toBe("2026-11-28T00:00:00.000Z");
});
it("현재 네이버 지도 링크의 실제 placeId·매장명·주소를 보존하고 일반 이미지 링크는 제외한다", () => {
  const map = { eventTarget: "placeDesc", placeId: "2076113979", searchEngine: "naver", name: "쿄우마가챠샵 LC타워점", address: "서울특별시 마포구 양화로 186" };
  const tag = `<a data-linktype="map" data-linkdata='${JSON.stringify(map)}'>지도</a>`;
  const doc = parseNaverArticle(url, html(String(epoch), tag + tag.replace('data-linktype="map"', 'data-linktype="img"')), collectedAt);
  expect(doc.places).toEqual([{ placeId: map.placeId, name: map.name, address: map.address }]);
  expect(doc.text).toContain(`지도 정보: ${map.name} / ${map.address}`);
  expect(parseNaverArticle(url, html(String(epoch), tag.replace('"naver"', '"other"')), collectedAt).places).toBeUndefined();
});
