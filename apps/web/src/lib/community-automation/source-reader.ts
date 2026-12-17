import { canonicalSourceUrl } from "./planner";

export interface SourceDocument {
  url: string;
  title: string;
  text: string;
  publishedAt: string;
  collectedAt: string;
  mapRanges?: { start: number; end: number }[];
  images?: string[];
  places?: { placeId: string; name: string; address: string }[];
  bodyTextLength?: number;
  imageLocations?: { url: string; offset: number }[];
  placeLocations?: { placeId: string; offset: number }[];
}

export const RESEARCH_USER_AGENT = "GachaMapResearch/1.0";
const MAX_HTML_BYTES = 1_000_000;

function decodeHtml(text: string): string {
  return text.replace(/&#(x[0-9a-f]+|\d+);/gi, (_, code: string) => {
    const n = code[0].toLowerCase() === "x" ? parseInt(code.slice(1), 16) : Number(code);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
  }).replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function plainText(html: string): string {
  return decodeHtml(html.replace(/<(br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, "\n").replace(/<[^>]*>/g, " "))
    .replace(/[\t\r ]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function attributes(tag: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    result[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3]);
  }
  return result;
}

function bodyContainer(html: string): string {
  const tags = /<div\b[^>]*>|<\/div\s*>/gi;
  let start = -1;
  let depth = 0;
  for (const match of html.matchAll(tags)) {
    const closing = /^<\//.test(match[0]);
    if (start < 0 && !closing) {
      const attr = attributes(match[0]);
      if (attr.class?.split(/\s+/).includes("se-main-container") || attr.id === "postViewArea") {
        start = match.index! + match[0].length;
        depth = 1;
      }
    } else if (start >= 0) {
      depth += closing ? -1 : 1;
      if (depth === 0) return html.slice(start, match.index);
    }
  }
  throw new Error("원문 본문 영역이 없거나 잘렸습니다.");
}

/** 본문 내 이미지 참조만 반환한다. 이 함수는 이미지를 요청하지 않는다. */
export function naverArticleImages(body: string): string[] {
  const urls = new Set<string>();
  for (const match of body.matchAll(/<img\b[^>]*>/gi)) {
    const attr = attributes(match[0]);
    if (!attr.class?.split(/\s+/).includes("se-image-resource")) continue;
    try {
      const url = new URL(attr["data-lazy-src"] ?? attr.src ?? "");
      if (url.protocol !== "https:" || url.username || url.password || url.port
        || !/^(?:mblogthumb-phinf|blogthumb|postfiles(?:-phinf)?|blogfiles)\.pstatic\.net$/.test(url.hostname)) continue;
      url.hash = "";
      urls.add(url.toString());
      if (urls.size >= 60) break;
    } catch { /* 알 수 없는 이미지 주소는 제외한다. */ }
  }
  return [...urls];
}

export function normalizePublicationDate(raw: string): string {
  const value = raw.trim();
  // 시간대가 없는 네이버 발행 시각은 한국 시각으로 처리한다.
  const local = /^(\d{4})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})\.?\s*(?:(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(value);
  let iso = value;
  if (local) {
    const [, year, month, day, hour = "00", minute = "00", second = "00"] = local;
    iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${hour.padStart(2, "0")}:${minute}:${second}+09:00`;
  }
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(iso) || !Number.isFinite(Date.parse(iso))) throw new Error("발행 시각을 확인할 수 없습니다.");
  // Date.parse가 2월 30일 등을 다음 달로 보정하는 경우도 거절한다.
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  if (new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) !== iso.slice(0, 10)) throw new Error("잘못된 발행 날짜입니다.");
  return new Date(iso).toISOString();
}

export function parseNaverArticle(url: string, rawHtml: string, collectedAt = new Date().toISOString()): SourceDocument {
  const canonical = canonicalSourceUrl(url);
  if (!/^https:\/\/blog\.naver\.com\/[a-zA-Z0-9_-]{2,64}\/\d+$/.test(canonical)) throw new Error("네이버 개별 게시물만 지원합니다.");
  if (Buffer.byteLength(rawHtml, "utf8") > MAX_HTML_BYTES) throw new Error("원문 크기 제한을 초과했습니다.");
  const html = rawHtml.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const metadata = new Map<string, string>();
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attr = attributes(match[0]);
    if (attr.content) metadata.set((attr.property ?? attr.name ?? "").toLowerCase(), attr.content);
  }
  const declaredUrl = metadata.get("og:url");
  if (declaredUrl && canonicalSourceUrl(declaredUrl) !== canonical) throw new Error("요청한 게시물과 원문 메타 URL이 다릅니다.");
  const title = metadata.get("og:title") ?? plainText(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "");
  let date = metadata.get("article:published_time") ?? metadata.get("og:article:published_time") ?? metadata.get("blog:published_time")
    ?? plainText(/<(?:span|p)\b[^>]*class=["'][^"']*\b(?:se_publishDate|blog_date)\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|p)>/i.exec(html)?.[1] ?? "");
  // 모바일의 'N시간 전' 대신 해당 게시물의 정확한 밀리초 메타를 사용한다.
  // 본문 속 임의 addDate나 수정 시각은 발행 시각으로 사용하지 않는다.
  if (!date || /^\d+\s*(?:분|시간|일)\s*전$/.test(date)) {
    const propertyTag = [...html.matchAll(/<div\b[^>]*>/gi)].find(m => attributes(m[0]).id === "_post_property");
    const epoch = propertyTag ? attributes(propertyTag[0]).adddate : undefined;
    if (epoch && /^\d{13}$/.test(epoch) && Number(epoch) > 0 && Number(epoch) <= Date.parse(collectedAt)) date = new Date(Number(epoch)).toISOString();
  }
  const body = bodyContainer(html);
  const images = naverArticleImages(body);
  let text = plainText(body);
  const bodyTextLength = text.length;
  const imageLocations: NonNullable<SourceDocument["imageLocations"]> = [];
  for (const match of body.matchAll(/<img\b[^>]*>/gi)) {
    const image = naverArticleImages(match[0])[0];
    if (image && images.includes(image)) imageLocations.push({ url: image, offset: plainText(body.slice(0, match.index)).length });
    if (imageLocations.length >= 60) break;
  }
  const mapRanges: { start: number; end: number }[] = [];
  const places: NonNullable<SourceDocument["places"]> = [];
  const placeLocations: NonNullable<SourceDocument["placeLocations"]> = [];
  for (const match of body.matchAll(/<[^>]+\bdata-linkdata\s*=[^>]+>/gi)) {
    const attr = attributes(match[0]);
    const data = attr["data-linkdata"];
    try {
      const map: unknown = JSON.parse(data);
      if (!map || typeof map !== "object" || !(("type" in map && map.type === "map") || (attr["data-linktype"] === "map" && "searchEngine" in map && map.searchEngine === "naver")) || !("address" in map) || typeof map.address !== "string" || map.address.length > 200) continue;
      const name = "name" in map ? map.name : "title" in map ? map.title : null;
      if (typeof name !== "string" || name.length > 100 || !name.trim() || !map.address.trim()) continue;
      if ("placeId" in map && typeof map.placeId === "string" && /^[1-9]\d{2,19}$/.test(map.placeId)) {
        if (places.length < 20 && !places.some(p => p.placeId === map.placeId)) places.push({ placeId: map.placeId, name, address: map.address });
        if (placeLocations.length < 40) placeLocations.push({ placeId: map.placeId, offset: plainText(body.slice(0, match.index)).length });
      }
      const line = `지도 정보: ${name} / ${map.address}`;
      const start = text.length + 2;
      text += `\n\n${line}`;
      mapRanges.push({ start, end: text.length });
    } catch { /* 알 수 없는 지도 형식은 추정하지 않는다. */ }
  }
  if (!title.trim() || text.length < 80 || text.length > 20_000) throw new Error("원문 제목/본문 길이를 확인하세요.");
  return { url: canonical, title: title.trim(), text, publishedAt: normalizePublicationDate(date), collectedAt, bodyTextLength, ...(imageLocations.length ? { imageLocations } : {}), ...(placeLocations.length ? { placeLocations } : {}), ...(mapRanges.length ? { mapRanges } : {}), ...(images.length ? { images } : {}), ...(places.length ? { places } : {}) };
}

interface RobotsGroup {
  agents: string[];
  rules: { allow: boolean; path: string }[];
  delay?: number;
}

export function robotsPolicy(text: string, path: string): { allowed: boolean; delayMs: number } {
  const groups: RobotsGroup[] = [];
  let group: RobotsGroup | undefined;
  let directivesStarted = false;
  for (const raw of text.split(/[\r\n]+/)) {
    const line = raw.replace(/#.*/, "").trim();
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === "user-agent") {
      if (!group || directivesStarted) { group = { agents: [], rules: [] }; groups.push(group); directivesStarted = false; }
      group.agents.push(value.toLowerCase());
    } else if (group && (key === "allow" || key === "disallow")) {
      directivesStarted = true;
      if (value) {
        if (!value.startsWith("/")) throw new Error("해석할 수 없는 robots 경로입니다.");
        group.rules.push({ allow: key === "allow", path: value });
      }
    } else if (group && key === "crawl-delay") {
      directivesStarted = true;
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > 30) throw new Error("지원 범위를 벗어난 수집 간격입니다.");
      group.delay = seconds;
    }
  }
  if (text.trim() && !groups.length) throw new Error("robots 응답을 확인할 수 없습니다.");
  const exact = groups.filter(g => g.agents.includes("gachamapresearch"));
  const chosen = exact.length ? exact : groups.filter(g => g.agents.includes("*"));
  const rules = chosen.flatMap(g => g.rules).filter(rule => {
    const pattern = rule.path.replace(/[.+?^{}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\$(?!$)/g, "\\$");
    return new RegExp(`^${pattern}`).test(path);
  }).sort((a, b) => b.path.replace(/\*/g, "").length - a.path.replace(/\*/g, "").length || Number(b.allow) - Number(a.allow));
  return { allowed: rules[0]?.allow ?? true, delayMs: Math.max(1000, ...chosen.map(g => (g.delay ?? 0) * 1000)) };
}

async function boundedText(response: Response, limit: number): Promise<string> {
  if (Number(response.headers.get("content-length")) > limit) { await response.body?.cancel(); throw new Error("응답 크기 제한 초과"); }
  if (!response.body) throw new Error("빈 응답입니다.");
  const reader = response.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw new Error("응답 크기 제한 초과");
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } finally { await reader.cancel(); }
}

export function createNaverReader(fetcher: typeof fetch = fetch, wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))) {
  let robots: string | undefined;
  let lastRequestAt = 0;
  return async (rawUrl: string): Promise<SourceDocument> => {
    const canonical = canonicalSourceUrl(rawUrl);
    if (!/^https:\/\/blog\.naver\.com\/[a-zA-Z0-9_-]{2,64}\/\d+$/.test(canonical)) throw new Error("허용되지 않은 원문 URL입니다.");
    const url = new URL(canonical.replace("https://blog.naver.com/", "https://m.blog.naver.com/"));
    const request = (target: string) => fetcher(target, { redirect: "error", headers: { "User-Agent": RESEARCH_USER_AGENT }, signal: AbortSignal.timeout(20_000) });
    if (robots === undefined) {
      const response = await request(`${url.origin}/robots.txt`);
      if (!response.ok) throw new Error("robots 확인 실패: 원문 요청을 중단합니다.");
      robots = await boundedText(response, 65_536);
    }
    const policy = robotsPolicy(robots, url.pathname);
    if (!policy.allowed) throw new Error("robots 정책으로 원문 수집이 제한됩니다.");
    const delay = lastRequestAt + policy.delayMs - Date.now();
    if (delay > 0) await wait(delay);
    lastRequestAt = Date.now();
    const response = await request(url.toString());
    if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) throw new Error("접근할 수 없는 HTML 원문입니다.");
    const html = await boundedText(response, MAX_HTML_BYTES);
    return parseNaverArticle(canonical, html);
  };
}
