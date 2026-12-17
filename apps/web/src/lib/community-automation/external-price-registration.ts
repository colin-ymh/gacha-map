import { createHash } from "node:crypto";
import type { CatalogProduct } from "./external-prices";
import { addressMatches } from "./research";
import { advertisementStatus, DAY_MS, PRICE_MAX_DAYS } from "./policy";
import { canonicalSourceUrl } from "./planner";
import { normalizePublicationDate, type SourceDocument } from "./source-reader";

export interface ReviewedExternalPrice {
  document: SourceDocument;
  shopName: string;
  shopAddress: string;
  productId: string;
  priceKrw: number;
  quotes: { shop: string; address: string; product: string; price: string };
  observation?: { date: string; quote: string };
  review: {
    reviewer: string;
    reviewedAt: string;
    shopConfirmed: boolean;
    productAndPriceConfirmed: boolean;
    note: string;
  };
}

interface ShopSnapshot {
  id: string;
  name: string;
  address: string;
  status: string;
  aliases?: string[];
}

interface RegistrationContext {
  catalog: CatalogProduct[];
  shops: ShopSnapshot[];
  existing: { shopId: string; productId: string }[];
  now: Date;
}

const compact = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const digest = (s: string) => createHash("sha256").update(s).digest("hex");

/** 원문을 읽고 검수한 내부 입력 전용. 외부 문서/모델 출력을 직접 넘기지 않는다. DB 쓰기는 없다. */
export function prepareExternalPriceRegistrations(candidates: ReviewedExternalPrice[], context: RegistrationContext) {
  if (candidates.length > 100 || !Number.isFinite(context.now.getTime())) throw new Error("가격 검수 배치 상한/날짜를 확인하세요.");
  const held: { productId: string; sourceUrl: string; reason: string }[] = [];
  const observations = [];
  for (const c of candidates) {
    const hold = (reason: string) => held.push({ productId: c.productId, sourceUrl: c.document.url, reason });
    const published = Date.parse(c.document.publishedAt);
    const collected = Date.parse(c.document.collectedAt);
    const reviewed = Date.parse(c.review.reviewedAt);
    const now = context.now.getTime();
    const product = context.catalog.find(p => p.id === c.productId);
    let sourceUrl: string;
    try { sourceUrl = canonicalSourceUrl(c.document.url); }
    catch { hold("invalid_source_url"); continue; }
    if (!/^https:\/\/blog\.naver\.com\/[\w-]{2,64}\/\d+$/.test(sourceUrl)) { hold("invalid_source_url"); continue; }
    if (!c.review.reviewer.trim() || !c.review.note.trim() || !c.review.shopConfirmed || !c.review.productAndPriceConfirmed) { hold("review_required"); continue; }
    if (![published, collected, reviewed].every(Number.isFinite) || published > collected || collected > reviewed || reviewed > now || published < now - PRICE_MAX_DAYS * DAY_MS) { hold("source_date_out_of_range"); continue; }
    if (advertisementStatus(c.document.text) !== "not_detected") { hold("advertisement_review_required"); continue; }
    if (Object.values(c.quotes).some(q => !q.trim() || q.length > 900 || !c.document.text.includes(q))) { hold("quote_mismatch"); continue; }
    if (compact(c.shopName).length < 2 || !compact(c.quotes.shop).includes(compact(c.shopName)) || !addressMatches(c.quotes.address, c.shopAddress)) { hold("shop_evidence_mismatch"); continue; }
    // 자동 수집과 달리 시리즈 메타가 없는 상품도 원문/사진을 검수한 별칭으로 연결한다.
    // 활성 상품 전체에서 같은 이름을 가진 대상이 있으면 임의로 고르지 않는다.
    const quoteKey = c.quotes.product.normalize("NFKC").toLowerCase().replace(/\s/g, "");
    const compactQuote = compact(c.quotes.product);
    const matchingProducts = context.catalog.filter(p => p.status === "active" && [p.name, ...p.aliases ?? []].some(name => {
      const key = compact(name);
      if (key.length < 7 || !compactQuote.includes(key) || p.seriesNames?.some(series => compact(series) === key)) return false;
      return new RegExp([...key].join("[^\\p{L}\\p{N}]*") + "(?!\\d)", "u").test(quoteKey);
    }));
    if (!product || product.status !== "active" || matchingProducts.length !== 1 || matchingProducts[0].id !== c.productId) { hold("product_evidence_ambiguous"); continue; }
    const priceText = c.quotes.price.replace(/,/g, "");
    const amounts = [...priceText.matchAll(/(?<![\d.])(\d+)\s*원/g)].map(m => Number(m[1]));
    if (!Number.isSafeInteger(c.priceKrw) || c.priceKrw < 1 || c.priceKrw > 1_000_000 || new Set(amounts).size !== 1 || amounts[0] !== c.priceKrw || !new RegExp(`(?<![\\d])1\\s*회\\s*(?:당|에)?\\s*${c.priceKrw}\\s*원`).test(priceText) || /할인|쿠폰|세트|묶음|중고|엔|JPY|품절|매진|예정/.test(priceText)) { hold("per_draw_price_unsupported"); continue; }
    let observedAt: string | null = null;
    if (c.observation) {
      const { date, quote } = c.observation;
      const dates = [...quote.matchAll(/(\d{4})\s*(?:년|[.\-/])\s*(\d{1,2})\s*(?:월|[.\-/])\s*(\d{1,2})/g)].map(m => `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`);
      try { observedAt = normalizePublicationDate(date); } catch { hold("observation_date_invalid"); continue; }
      if (!c.document.text.includes(quote) || !dates.includes(date) || !/방문|촬영|확인|관찰|구매/.test(quote) || Date.parse(observedAt) > published || Date.parse(observedAt) < now - PRICE_MAX_DAYS * DAY_MS) { hold("observation_date_unsupported"); continue; }
    }
    // 같은 주소의 중복 지점도 임의로 하나를 고르지 않는다.
    const sameAddress = context.shops.filter(s => addressMatches(c.quotes.address, s.address));
    const shop = sameAddress.length === 1 ? sameAddress[0] : undefined;
    const matchingName = shop && [shop.name, ...shop.aliases ?? []].some(name => compact(name) === compact(c.shopName));
    const blocker = sameAddress.length > 1 ? "ambiguous_shop"
      : !shop ? "shop_registration_required"
      : !matchingName || shop.status !== "active" ? "shop_inactive_or_mismatched"
      : context.existing.some(e => e.shopId === shop.id && e.productId === product.id) ? "existing_registration" : null;
    observations.push({
      id: digest(JSON.stringify([sourceUrl, compact(c.shopName), compact(c.shopAddress), product.id, observedAt, c.priceKrw])),
      sourceKind: "external_blog" as const, sourceUrl, shopId: matchingName ? shop!.id : null,
      shopName: c.shopName, shopAddress: c.shopAddress,
      productId: product.id, productName: product.name, priceKrw: c.priceKrw, unit: "per_draw" as const,
      observedAt, dateBasis: observedAt ? "observed" as const : "published" as const,
      publishedAt: c.document.publishedAt, collectedAt: c.document.collectedAt,
      bodySha256: digest(c.document.text), quotes: c.quotes, review: c.review, blocker,
    });
  }
  const unique = [...new Map(observations.map(o => [o.id, o])).values()];
  for (const o of unique) {
    if (unique.some(other => compact(other.shopName) === compact(o.shopName) && compact(other.shopAddress) === compact(o.shopAddress) && other.productId === o.productId && other.priceKrw !== o.priceKrw)) o.blocker = "conflicting_prices";
    if (o.blocker) held.push({ productId: o.productId, sourceUrl: o.sourceUrl, reason: o.blocker });
  }
  return { version: 1 as const, generatedAt: context.now.toISOString(), databaseWrites: false as const,
    observations: unique, registrations: unique.filter(o => !o.blocker), held };
}
