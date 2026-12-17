import { DAY_MS, REVIEW_MAX_DAYS } from "./policy";
import { canonicalSourceUrl } from "./planner";

export interface BlogCandidate {
  url: string;
  title: string;
  snippet: string;
  authorUrl: string;
  publishedDate: string;
  collectedAt: string;
  reviewed: false;
}
export class BlogDiscoveryError extends Error {
  constructor(readonly status: number, readonly retryAfterMs = 1000) { super(`블로그 검색 실패 (HTTP ${status}). 검색 API 권한을 확인하세요.`); }
}

export function getNaverCredentials(environment: Record<string, string | undefined> = process.env): { clientId: string; clientSecret: string } {
  const dedicated = environment.COMMUNITY_NAVER_CLIENT_ID !== undefined || environment.COMMUNITY_NAVER_CLIENT_SECRET !== undefined;
  const clientId = dedicated ? environment.COMMUNITY_NAVER_CLIENT_ID : environment.NAVER_CLIENT_ID;
  const clientSecret = dedicated ? environment.COMMUNITY_NAVER_CLIENT_SECRET : environment.NAVER_CLIENT_SECRET;
  if (!clientId || !clientSecret) throw new Error("NAVER_CLIENT_ID/NAVER_CLIENT_SECRET 또는 COMMUNITY_NAVER_CLIENT_ID/COMMUNITY_NAVER_CLIENT_SECRET을 한 쌍으로 설정하세요.");
  return { clientId, clientSecret };
}

function stripMarkup(value: string): string {
  return value.replace(/<[^>]*>/g, "").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

// 검색 스니펫은 조사 후보일 뿐, 매장 매칭/가격/리뷰의 확정 근거가 아니다.
export async function discoverBlogs(query: string, credentials: { clientId: string; clientSecret: string }, fetcher: typeof fetch = fetch, sort: "date" | "sim" = "date"): Promise<BlogCandidate[]> {
  if (!query.trim() || query.length > 200) throw new Error("검색어는 1~200자로 입력하세요.");
  if (!credentials.clientId || !credentials.clientSecret) throw new Error("블로그 검색 API 자격증명이 필요합니다.");
  const url = new URL("https://openapi.naver.com/v1/search/blog.json");
  url.searchParams.set("query", query);
  url.searchParams.set("display", "30");
  url.searchParams.set("sort", sort);
  const response = await fetcher(url, {
    headers: { "X-Naver-Client-Id": credentials.clientId, "X-Naver-Client-Secret": credentials.clientSecret },
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) { await response.body?.cancel(); throw new BlogDiscoveryError(response.status, Math.min(2000, Math.max(1000, Number(response.headers.get("retry-after") ?? 1) * 1000 || 1000))); }
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("items" in body) || !Array.isArray(body.items)) throw new Error("블로그 검색 응답 형식이 올바르지 않습니다.");
  const collectedAt = new Date().toISOString();
  return body.items.map((item: unknown) => {
    if (!item || typeof item !== "object") throw new Error("블로그 검색 항목이 올바르지 않습니다.");
    const row = item as Record<string, unknown>;
    for (const key of ["link", "title", "description", "bloggerlink", "postdate"]) {
      if (typeof row[key] !== "string") throw new Error("블로그 검색 항목에 필수 필드가 없습니다.");
    }
    return {
      url: row.link as string,
      title: stripMarkup(row.title as string),
      snippet: stripMarkup(row.description as string),
      authorUrl: row.bloggerlink as string,
      publishedDate: row.postdate as string,
      collectedAt,
      reviewed: false,
    };
  });
}

export function rankBlogCandidates(candidates: BlogCandidate[], target: { name: string; address: string; aliases?: string[] }, now = new Date()): { selected: BlogCandidate[]; skipped: { url: string; reason: string }[] } {
  const normalized = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const names = [target.name, ...target.aliases ?? []].map(normalized).filter(Boolean);
  const places = target.address.split(/\s+/).filter(t => /[구동읍면]$/.test(t)).map(normalized);
  const seen = new Set<string>();
  const scored: { candidate: BlogCandidate; score: number }[] = [];
  const skipped: { url: string; reason: string }[] = [];
  for (const candidate of candidates) {
    let key: string;
    try {
      const url = new URL(candidate.url);
      if (url.protocol !== "https:" || !["blog.naver.com", "m.blog.naver.com"].includes(url.hostname) || url.username || url.password) throw new Error();
      key = canonicalSourceUrl(candidate.url);
      if (!/^https:\/\/blog\.naver\.com\/[a-zA-Z0-9_-]{2,64}\/\d+$/.test(key)) throw new Error();
    } catch { skipped.push({ url: candidate.url, reason: "unsupported_url" }); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    const date = /^(\d{4})(\d{2})(\d{2})$/.exec(candidate.publishedDate);
    const published = date ? Date.parse(`${date[1]}-${date[2]}-${date[3]}T00:00:00+09:00`) : NaN;
    if (!Number.isFinite(published) || published > now.getTime() || published < now.getTime() - REVIEW_MAX_DAYS * DAY_MS) {
      skipped.push({ url: key, reason: "candidate_date_out_of_range" }); continue;
    }
    const title = normalized(candidate.title);
    const snippet = normalized(candidate.snippet);
    const titleMatch = names.some(name => title.includes(name));
    const snippetMatch = names.some(name => snippet.includes(name));
    if (!titleMatch && !snippetMatch) { skipped.push({ url: key, reason: "shop_not_mentioned" }); continue; }
    let score = (titleMatch ? 100 : 0) + (snippetMatch ? 30 : 0);
    if (/후기|방문|투어|가챠샵|가챠숍/.test(candidate.title)) score += 25;
    if (places.some(place => title.includes(place) || snippet.includes(place))) score += 10;
    if (/목록|리스트|맛집|버거|식당/.test(candidate.title) && !titleMatch) score -= 60;
    score += Math.max(0, 10 - (now.getTime() - published) / 86_400_000);
    scored.push({ candidate: { ...candidate, url: key }, score });
  }
  scored.sort((a, b) => b.score - a.score || a.candidate.url.localeCompare(b.candidate.url));
  return { selected: scored.map(s => s.candidate), skipped };
}
