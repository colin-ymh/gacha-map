import type { SourceDocument } from "./source-reader";
import type { PriceResearchTarget } from "./price-source-collection";
import { addressMatches } from "./research";

const key = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
export interface PriceSourceSection { start: number; end: number; placeId: string | null; name: string | null; shopIds: string[] }
export function sourceLines(document: SourceDocument) {
  const end = document.bodyTextLength ?? (document.mapRanges?.length ? Math.min(...document.mapRanges.map(r => r.start)) - 2 : document.text.length);
  return [...document.text.slice(0, end).matchAll(/[^\n]+/g)].map(m => ({ text: m[0], offset: m.index! })).filter(l => key(l.text).length > 0);
}

export function priceSourceSections(document: SourceDocument, targets: PriceResearchTarget[]): PriceSourceSection[] {
  const lines = sourceLines(document);
  const end = document.bodyTextLength ?? (document.mapRanges?.length ? Math.min(...document.mapRanges.map(r => r.start)) - 2 : document.text.length);
  const places = document.places ?? [];
  const sections: PriceSourceSection[] = [];
  let section: PriceSourceSection | undefined, openedAt = -10;
  const start = (offset: number, place?: typeof places[number]) => {
    if (section) section.end = offset;
    section = { start: offset, end, placeId: place?.placeId ?? null, name: place?.name ?? null,
      shopIds: place ? targets.filter(t => (!t.naverPlaceId || t.naverPlaceId === place.placeId)
        && [t.shop.name, ...t.aliases].some(n => key(n) === key(place.name)) && addressMatches(place.address, t.shop.address)).map(t => t.shop.id) : [] };
    sections.push(section);
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], text = line.text.trim();
    const heading = /^(?:\d{1,2}[.)]|[①-⑳])\s*\S.{0,100}$/.test(text) && !/[\d,]+\s*원|[（(]\s*\d{1,3}(?:,\d{3})+\s*[)）]/.test(text);
    const resets = /^(?:번외로|피규어샵\s*[/·,]?\s*소품샵\s*추천|소품샵\s*추천|피규어샵\s*추천)$/.test(text);
    const fullName = places.filter(p => key(text) === key(p.name));
    if (heading || resets) {
      const named = heading ? places.filter(p => key(text.replace(/^\d{1,2}[.)]\s*/, "")) === key(p.name)) : [];
      start(line.offset, named.length === 1 ? named[0] : undefined); openedAt = i;
    } else if (fullName.length === 1) {
      const place = fullName[0];
      if (section && i - openedAt <= 2 && (!section.placeId || section.placeId === place.placeId)) {
        const from = section.start; sections.pop(); section = undefined; start(from, place);
      } else if (section?.placeId !== place.placeId || i - openedAt > 2) start(line.offset, place);
      openedAt = i;
    }
  }
  if (!sections.length) {
    const matching = targets.filter(t => [t.shop.name, ...t.aliases].some(n => key(document.text.slice(0, end)).includes(key(n))) && addressMatches(document.text.slice(0, end), t.shop.address)
      && places.every(p => (!t.naverPlaceId || t.naverPlaceId === p.placeId) && [t.shop.name, ...t.aliases].some(n => key(n) === key(p.name)) && addressMatches(p.address, t.shop.address)));
    // 이전 캐시도 단일 지점 근거만 있는 경우에 한해 본문을 하나의 구간으로 쓴다.
    const allowed = matching.length === 1 && places.length <= 1;
    return [{ start: 0, end, placeId: allowed ? places[0]?.placeId ?? null : null, name: allowed ? matching[0].shop.name : null,
      shopIds: allowed ? [matching[0].shop.id] : [] }];
  }
  return sections;
}

/** 같은 구간에 있는 사진의 근접성만 표시한다. 상품/JAN 판독 완료를 뜻하지 않는다. */
export function sectionImageEvidence(document: SourceDocument, section: PriceSourceSection, offset: number, priceOffsets: number[] = []) {
  return (document.imageLocations ?? []).filter(p => document.images?.includes(p.url) && Number.isInteger(p.offset) && p.offset >= section.start && p.offset < section.end)
    .map(p => ({ url: p.url, imageOffset: p.offset, distance: Math.abs(p.offset - offset), relation: "same_shop_section" as const, productConfirmed: false as const }))
    .filter(p => !priceOffsets.some(other => other !== offset && Math.abs(p.imageOffset - other) <= p.distance))
    .sort((a, b) => a.distance - b.distance).filter((p, i, all) => all.findIndex(x => x.url === p.url) === i).slice(0, 3)
    .map(p => ({ url: p.url, distance: p.distance, relation: p.relation, productConfirmed: p.productConfirmed }));
}
