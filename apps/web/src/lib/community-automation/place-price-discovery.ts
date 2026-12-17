import { canonicalSourceUrl } from "./planner";
import { normalizePublicationDate } from "./source-reader";
import { addressMatches } from "./research";
import { PRICE_RESEARCH_REGIONS, parsePriceResearchTargets, type PriceResearchTarget, type PriceSourceQueueItem } from "./price-source-collection";

export class PlaceReviewInputError extends Error {}
interface PlaceReview {
  url: string;
  title: string;
  publishedDate: string;
}
interface PlaceReviewList {
  shopId: string;
  placeId: string;
  placeName: string;
  placeAddress: string;
  sourceUrl: string;
  reviews: PlaceReview[];
}
export interface PlaceReviewSnapshot {
  version: 1;
  capturedAt: string;
  places: PlaceReviewList[];
}
function fail(message: string): never { throw new PlaceReviewInputError(message); }
const compact = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const day = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10).replaceAll("-", "");

/** 접근 가능한 환경에서 확보한 목록 입력이다. 네이버에서 자동 다운로드한 것으로 표시하지 않는다. */
export function parsePlaceReviewSnapshot(raw: unknown, targets: PriceResearchTarget[], now = new Date()): PlaceReviewSnapshot {
  targets = parsePriceResearchTargets({ version: 1, targets });
  const s = raw as PlaceReviewSnapshot | null;
  const captured = typeof s?.capturedAt === "string" ? Date.parse(s.capturedAt) : NaN;
  if (!Number.isFinite(now.getTime()) || !s || s.version !== 1 || !Number.isFinite(captured) || captured > now.getTime() || captured < now.getTime() - 86_400_000
    || !Array.isArray(s.places) || !s.places.length || s.places.length > 20) fail("24시간 이내의 플레이스 리뷰 목록 입력이 필요합니다.");
  const seen = new Set<string>();
  const dates = new Map<string, string>();
  const places: PlaceReviewList[] = [];
  for (const p of s.places) {
    if (!p || typeof p.shopId !== "string" || typeof p.placeId !== "string" || !/^[1-9]\d{2,19}$/.test(p.placeId) || seen.has(p.shopId)
      || typeof p.placeName !== "string" || !p.placeName.trim() || p.placeName.length > 100
      || typeof p.placeAddress !== "string" || !p.placeAddress.trim() || p.placeAddress.length > 200
      || typeof p.sourceUrl !== "string" || !Array.isArray(p.reviews) || p.reviews.length > 100) fail("플레이스 리뷰 목록의 매장/ID/이름/주소/목록 형식을 확인하세요.");
    const target = targets.find(t => t.shop.id === p.shopId);
    if (!target?.naverPlaceId || target.naverPlaceId !== p.placeId) fail("조사 대상의 확인된 naverPlaceId와 리뷰 목록의 ID가 일치해야 합니다.");
    if (![target.shop.name, ...target.aliases].some(n => compact(n) === compact(p.placeName)) || !addressMatches(p.placeAddress, target.shop.address)) fail("플레이스 이름/주소가 조사 대상과 다릅니다. 이전·다른 지점 매핑을 확인하세요.");
    try {
      const u = new URL(p.sourceUrl);
      if (u.protocol !== "https:" || u.username || u.password || u.port || !["m.place.naver.com", "pcmap.place.naver.com"].includes(u.hostname)
        || !new RegExp(`^/[a-z]+/${p.placeId}/review/ugc/?$`).test(u.pathname) || u.hash) throw Error();
    } catch { fail("해당 플레이스의 블로그 리뷰 원본 목록 URL이 필요합니다."); }
    const reviews: PlaceReview[] = [];
    for (const r of p.reviews) {
      if (!r || typeof r.url !== "string" || r.url.length > 500 || typeof r.title !== "string" || !r.title.trim() || r.title.length > 500
        || typeof r.publishedDate !== "string" || !/^\d{8}$/.test(r.publishedDate)) fail("리뷰 원문 URL/제목/게시일을 확인하세요.");
      try {
        const inputUrl = new URL(r.url);
        if (inputUrl.protocol !== "https:" || inputUrl.username || inputUrl.password || inputUrl.port || !["blog.naver.com", "m.blog.naver.com"].includes(inputUrl.hostname)) throw Error();
        const canonical = canonicalSourceUrl(r.url);
        if (!/^https:\/\/blog\.naver\.com\/[\w-]{2,64}\/\d+$/.test(canonical)) throw Error();
        const iso = `${r.publishedDate.slice(0, 4)}-${r.publishedDate.slice(4, 6)}-${r.publishedDate.slice(6, 8)}T00:00:00+09:00`;
        normalizePublicationDate(iso);
        if (r.publishedDate > day(new Date(captured))) throw Error();
        if (dates.has(canonical) && dates.get(canonical) !== r.publishedDate) fail("같은 리뷰 원문의 게시일이 목록에서 충돌합니다.");
        dates.set(canonical, r.publishedDate);
        reviews.push({ url: canonical, title: r.title.trim(), publishedDate: r.publishedDate });
      } catch { fail("리뷰 원문은 네이버 개별 게시물이어야 하며 게시일은 유효한 과거 날짜여야 합니다."); }
    }
    seen.add(p.shopId);
    places.push({ shopId: p.shopId, placeId: p.placeId, placeName: p.placeName, placeAddress: p.placeAddress, sourceUrl: p.sourceUrl, reviews });
  }
  return { version: 1, capturedAt: s.capturedAt, places };
}

export function discoverPlacePriceQueue(snapshot: PlaceReviewSnapshot, targets: PriceResearchTarget[], canRead: (url: string) => boolean, now = new Date()) {
  // 공개 함수 호출도 입력 검증을 통과시킨다.
  const validated = parsePlaceReviewSnapshot(snapshot, targets, now);
  const cutoff = day(new Date(now.getTime() - 14 * 86_400_000));
  const queues = new Map<string, PlaceReview[]>();
  const links = new Map<string, string[]>();
  const skipped = new Set<string>();
  const excluded: { shopId: string; url: string; reason: string }[] = [];
  for (const p of validated.places) {
    const unique = new Map<string, PlaceReview>();
    for (const r of p.reviews) {
      const previous = unique.get(r.url);
      if (previous && previous.publishedDate !== r.publishedDate) fail("같은 리뷰 원문의 게시일이 목록 안에서 충돌합니다.");
      unique.set(r.url, r);
    }
    const selected = [...unique.values()].filter(r => {
      if (r.publishedDate < cutoff) { excluded.push({ shopId: p.shopId, url: r.url, reason: "price_search_date_out_of_range" }); return false; }
      if (!canRead(r.url)) { skipped.add(r.url); return false; }
      links.set(r.url, [...(links.get(r.url) ?? []), p.shopId]); return true;
    }).sort((a, b) => b.publishedDate.localeCompare(a.publishedDate) || a.url.localeCompare(b.url));
    queues.set(p.shopId, selected);
  }
  const ordered: PriceResearchTarget[] = [];
  for (let i = 0; i < targets.length; i++) for (const region of PRICE_RESEARCH_REGIONS) {
    const t = targets.filter(t => t.region === region && queues.has(t.shop.id))[i];
    if (t) ordered.push(t);
  }
  const queue: PriceSourceQueueItem[] = [], seen = new Set<string>();
  while (queue.length < 60) {
    let progressed = false;
    for (const t of ordered) {
      const candidates = queues.get(t.shop.id)!;
      let r = candidates.shift();
      while (r && seen.has(r.url)) r = candidates.shift();
      if (!r) continue;
      progressed = true; seen.add(r.url);
      queue.push({ ...r, targetIds: links.get(r.url)! });
      if (queue.length === 60) break;
    }
    if (!progressed) break;
  }
  return { discoveryKind: "place_review_list_import" as const, queue, searchCalls: 0, modelCalls: 0, processedSkipped: skipped.size, excluded,
    missingTargetIds: targets.filter(t => !validated.places.some(p => p.shopId === t.shop.id)).map(t => t.shop.id),
    placeConnections: queue.map(q => ({ url: q.url, places: validated.places.filter(p => q.targetIds.includes(p.shopId)).map(p => ({ shopId: p.shopId, placeId: p.placeId, sourceUrl: p.sourceUrl, capturedAt: validated.capturedAt })) })) };
}
