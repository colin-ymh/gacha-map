import { rankBlogCandidates, type BlogCandidate } from "./discovery";
import { canonicalSourceUrl } from "./planner";
import type { SourceDocument } from "./source-reader";
import type { TrackedPriceSource } from "./price-collection-store";

export const PRICE_RESEARCH_REGIONS = ["홍대", "신촌", "합정", "연남"] as const;
export interface PriceResearchTarget {
  naverPlaceId?: string;
  region: typeof PRICE_RESEARCH_REGIONS[number];
  shop: { id: string; name: string; address: string };
  aliases: string[];
  query: string;
}
export interface PriceSourceQueueItem {
  url: string;
  title: string;
  publishedDate: string;
  targetIds: string[];
}

export function parsePriceResearchTargets(value: unknown): PriceResearchTarget[] {
  if (!value || typeof value !== "object" || !("version" in value) || value.version !== 1
    || !("targets" in value) || !Array.isArray(value.targets) || !value.targets.length || value.targets.length > 20) throw new Error("조사 대상은 version=1, 1~20개입니다.");
  const ids = new Set<string>();
  const placeIds = new Set<string>();
  for (const row of value.targets) {
    if (!row || !PRICE_RESEARCH_REGIONS.includes(row.region) || !row.shop
      || typeof row.shop.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(row.shop.id) || ids.has(row.shop.id)
      || typeof row.shop.name !== "string" || !row.shop.name.trim() || row.shop.name.length > 100
      || typeof row.shop.address !== "string" || !row.shop.address.trim() || row.shop.address.length > 200
      || !Array.isArray(row.aliases) || row.aliases.length > 10 || !row.aliases.every((a: unknown) => typeof a === "string" && a.trim().length >= 2 && a.length <= 100)
      || typeof row.query !== "string" || !row.query.trim() || row.query.length > 200
      || (row.naverPlaceId !== undefined && (typeof row.naverPlaceId !== "string" || !/^[1-9]\d{2,19}$/.test(row.naverPlaceId) || placeIds.has(row.naverPlaceId)))) throw new Error("매장 ID/지역/이름/주소/별칭/검색어/플레이스 ID를 확인하세요.");
    ids.add(row.shop.id);
    if (row.naverPlaceId) placeIds.add(row.naverPlaceId);
  }
  return value.targets.map(t => ({ region: t.region, shop: { ...t.shop }, aliases: [...t.aliases], query: t.query, ...(t.naverPlaceId ? { naverPlaceId: t.naverPlaceId } : {}) }));
}

export function buildPriceSourceQueue(targets: PriceResearchTarget[], results: Map<string, BlogCandidate[]>, now: Date, limit = 60) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 60 || !Number.isFinite(now.getTime())) throw new Error("원문 큐 상한/날짜를 확인하세요.");
  const day = (date: Date) => new Date(date.getTime() + 9 * 3600_000).toISOString().slice(0, 10).replaceAll("-", "");
  const cutoff = day(new Date(now.getTime() - 14 * 86_400_000));
  const latest = day(now);
  const queues = new Map<string, BlogCandidate[]>();
  const excluded: { shopId: string; url: string; reason: string }[] = [];
  const metrics = targets.map(t => {
    const recent = (results.get(t.shop.id) ?? []).filter(c => {
      let reason: string | undefined;
      if (!/^\d{8}$/.test(c.publishedDate) || c.publishedDate < cutoff || c.publishedDate > latest) reason = "price_search_date_out_of_range";
      else if (/신도림|구로|수원|부산|성수|잠실|용산|강남|대전|인천|부평/.test(c.title) && !c.title.includes(t.region)) reason = "other_region_in_title";
      if (reason) { excluded.push({ shopId: t.shop.id, url: c.url, reason }); return false; }
      return true;
    });
    const selected = rankBlogCandidates(recent, { ...t.shop, aliases: t.aliases }, now).selected.sort((a, b) => b.publishedDate.localeCompare(a.publishedDate));
    queues.set(t.shop.id, [...selected]);
    return { shopId: t.shop.id, region: t.region, shopName: t.shop.name, recentRelevantPosts: selected.length, recentAuthors: new Set(selected.map(c => c.authorUrl)).size };
  });
  const associations = new Map<string, string[]>();
  for (const t of targets) for (const c of queues.get(t.shop.id) ?? []) {
    const ids = associations.get(c.url) ?? [];
    ids.push(t.shop.id); associations.set(c.url, ids);
  }
  // 한 지역/한 매장이 전체 큐를 차지하지 않게 지역과 지점을 순환한다.
  const ordered: PriceResearchTarget[] = [];
  for (let i = 0; i < targets.length; i++) for (const region of PRICE_RESEARCH_REGIONS) {
    const target = targets.filter(t => t.region === region)[i];
    if (target) ordered.push(target);
  }
  const queue: PriceSourceQueueItem[] = [];
  const seen = new Set<string>();
  while (queue.length < limit) {
    let progressed = false;
    for (const t of ordered) {
      const candidates = queues.get(t.shop.id)!;
      let candidate = candidates.shift();
      while (candidate && seen.has(candidate.url)) candidate = candidates.shift();
      if (!candidate) continue;
      progressed = true; seen.add(candidate.url);
      queue.push({ url: candidate.url, title: candidate.title, publishedDate: candidate.publishedDate, targetIds: associations.get(candidate.url)! });
      if (queue.length >= limit) break;
    }
    if (!progressed) break;
  }
  return { queue, metrics, excluded };
}

export function parsePriceSourceQueue(value: unknown): PriceSourceQueueItem[] {
  if (!Array.isArray(value) || value.length > 60) throw new Error("원문 큐는 최대 60개입니다.");
  const seen = new Set<string>();
  for (const item of value) {
    if (!item || typeof item.url !== "string" || !/^https:\/\/blog\.naver\.com\/[\w-]{2,64}\/\d+$/.test(item.url)
      || canonicalSourceUrl(item.url) !== item.url || seen.has(item.url) || typeof item.title !== "string"
      || typeof item.publishedDate !== "string" || !/^\d{8}$/.test(item.publishedDate)
      || !Array.isArray(item.targetIds) || !item.targetIds.length || item.targetIds.length > 20 || !item.targetIds.every((id: unknown) => typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))) throw new Error("원문 큐 URL/대상/날짜를 확인하세요.");
    seen.add(item.url);
  }
  return value;
}

export async function readPriceSourceBatch(queue: PriceSourceQueueItem[], read: (url: string) => Promise<SourceDocument>, onResult: (result: PriceSourceReadResult) => Promise<void>) {
  if (queue.length > 20) throw new Error("한 번에 최대 20개 원문을 읽습니다.");
  const results: PriceSourceReadResult[] = [];
  for (const item of queue) {
    let result: PriceSourceReadResult;
    try { result = { url: item.url, targetIds: item.targetIds, status: "read", document: await read(item.url) }; }
    catch (error) { result = { url: item.url, targetIds: item.targetIds, status: "failed", reason: error instanceof Error ? error.message : "원문 읽기 실패" }; }
    // 저장 실패는 수집 실패로 숨기지 않고 중단한다.
    await onResult(result);
    results.push(result);
  }
  return results;
}

export type PriceSourceReadResult = { url: string; targetIds: string[] } & (
  { status: "read"; document: SourceDocument } | { status: "failed"; reason: string }
);

/** RSS 대신 공식 검색 결과의 작성자를 확인한다. 검색 결과 밖의 새 글 포착은 보장하지 않는다. */
export async function discoverPriceSourceQueue(options: {
  targets: PriceResearchTarget[];
  sources: TrackedPriceSource[];
  mode: "new" | "sources" | "all";
  canRead: (url: string) => boolean;
  search: (query: string, sort: "sim" | "date") => Promise<BlogCandidate[]>;
  now: Date;
  onSearch?: (query: string, sort: string, candidates: BlogCandidate[], calls: number) => Promise<void>;
}) {
  const { targets, sources, mode, canRead, search, now } = options;
  const responses = new Map<string, BlogCandidate[]>();
  const results = new Map<string, BlogCandidate[]>();
  let searchCalls = 0;
  const processedSkipped = new Set<string>();
  async function request(query: string, sort: "sim" | "date") {
    const k = JSON.stringify([query, sort]);
    const cached = responses.get(k);
    if (cached) return cached;
    if (searchCalls >= 40) throw new Error("검색 호출 상한 40회를 초과했습니다.");
    searchCalls++;
    const candidates = await search(query, sort);
    await options.onSearch?.(query, sort, candidates, searchCalls);
    responses.set(k, candidates);
    return candidates;
  }
  for (const target of targets) {
    const tracked = sources.filter(s => s.tracking && s.targetIds.includes(target.shop.id));
    const candidates: BlogCandidate[] = [];
    if (mode !== "new" && tracked.length) {
      const authors = new Set(tracked.map(s => s.blogId));
      const recent = await request(target.query, "date");
      candidates.push(...recent.filter(c => {
        try { return authors.has(new URL(canonicalSourceUrl(c.url)).pathname.split("/")[1]); } catch { return false; }
      }));
    }
    if (mode !== "sources") for (const sort of ["sim", "date"] as const) candidates.push(...await request(target.query, sort));
    results.set(target.shop.id, candidates.filter(c => {
      try { const url = canonicalSourceUrl(c.url); if (canRead(url)) return true; processedSkipped.add(url); } catch { /* 잘못된 URL은 제외한다. */ }
      return false;
    }));
  }
  return { ...buildPriceSourceQueue(targets, results, now), searchCalls, processedSkipped: processedSkipped.size,
    trackedSources: sources.filter(s => s.tracking).length };
}
