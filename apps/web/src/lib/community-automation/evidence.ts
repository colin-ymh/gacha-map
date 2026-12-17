import { createHash } from "node:crypto";
import type { SourceDocument } from "./source-reader";
import type { Extraction, ResearchTarget } from "./research";

export interface EvidenceSegment { id: string; text: string; start: number; end: number; kind: "body" | "map" }
export interface EvidenceReferences {
  documentHash: string;
  shop: string[];
  address: string[];
  summary: string[];
  advertisement: string[];
  adStatus: "disclosed" | "not_detected" | "unclear";
  products: { productId: string; ids: string[] }[];
  prices: { productId: string; ids: string[]; dateIds: string[] }[];
}

export function documentHash(document: SourceDocument): string {
  return createHash("sha256").update(document.text).digest("hex");
}

export function buildEvidenceSegments(document: SourceDocument): EvidenceSegment[] {
  const prefix = documentHash(document).slice(0, 12);
  const result: EvidenceSegment[] = [];
  for (const match of document.text.matchAll(/[^\n]+/g)) {
    let start = match.index!;
    const limit = start + match[0].length;
    while (start < limit) {
      while (start < limit && /\s/.test(document.text[start])) start++;
      if (start >= limit) break;
      let end = Math.min(start + 280, limit);
      if (end < limit) {
        const space = document.text.lastIndexOf(" ", end);
        if (space > start + 100) end = space;
      }
      while (end > start && /\s/.test(document.text[end - 1])) end--;
      result.push({ id: `${prefix}:p${result.length + 1}`, text: document.text.slice(start, end), start, end, kind: document.mapRanges?.some(r => start >= r.start && end <= r.end) ? "map" : "body" });
      start = end;
    }
  }
  return result;
}

export function selectedEvidenceSegments(document: SourceDocument, target: ResearchTarget): EvidenceSegment[] {
  const segments = buildEvidenceSegments(document);
  const compact = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const names = [target.shop.name, ...target.shopAliases ?? [], ...target.products.map(p => p.name)].map(compact);
  const chosen = new Set<number>();
  const priority = new Map<number, number>();
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s.kind === "map" || /협찬|제공받|원고료|체험단|파트너스/.test(s.text) || names.some(name => name && compact(s.text).includes(name))) {
      const score = s.kind === "map" ? 1000 : /협찬|제공받|원고료|체험단|파트너스/.test(s.text) ? 900 : 500;
      for (let j = Math.max(0, i - 2); j <= Math.min(segments.length - 1, i + 2); j++) { chosen.add(j); priority.set(j, Math.max(priority.get(j) ?? 0, score - Math.abs(i - j) * 100)); }
    }
  }
  if (!chosen.size) segments.forEach((_, i) => chosen.add(i));
  const selected: EvidenceSegment[] = [];
  let size = 0;
  for (const i of [...chosen].sort((a, b) => (priority.get(b) ?? 0) - (priority.get(a) ?? 0) || a - b)) {
    if (selected.length >= 60) break;
    if (size + segments[i].text.length > 10_000) continue;
    selected.push(segments[i]); size += segments[i].text.length;
  }
  return selected.sort((a, b) => a.start - b.start);
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("근거 응답 형식 오류");
  return value as Record<string, unknown>;
}

export function materializeEvidence(document: SourceDocument, value: unknown): Extraction {
  const raw = object(value);
  if (raw.version !== 2) throw new Error("근거 응답 버전 오류");
  const segments = new Map(buildEvidenceSegments(document).map(s => [s.id, s]));
  const ids = (value: unknown): string[] => {
    if (!Array.isArray(value) || value.length > 3 || new Set(value).size !== value.length || !value.every(id => typeof id === "string" && segments.has(id))) throw new Error("다른 문서/존재하지 않는 근거 ID");
    return value as string[];
  };
  const quote = (list: string[]) => list.map(id => segments.get(id)!.text).join("\n\n");
  const shop = ids(raw.shopEvidenceIds), address = ids(raw.addressEvidenceIds), summary = ids(raw.summaryEvidenceIds), advertisement = ids(raw.adEvidenceIds);
  if (!["disclosed", "not_detected", "unclear"].includes(String(raw.adStatus))) throw new Error("광고 판단 형식 오류");
  if (raw.adStatus === "disclosed" && !advertisement.length) throw new Error("광고 판단 근거 없음");
  if (!Array.isArray(raw.products) || raw.products.length > 30 || !Array.isArray(raw.prices) || raw.prices.length > 30) throw new Error("상품 근거 형식 오류");
  const products = raw.products.map(value => { const p = object(value); if (typeof p.productId !== "string") throw new Error("상품 ID 오류"); return { productId: p.productId, ids: ids(p.evidenceIds) }; });
  const prices = raw.prices.map(value => { const p = object(value); if (typeof p.productId !== "string" || !Number.isSafeInteger(p.amountKrw) || typeof p.observedDate !== "string") throw new Error("가격 근거 형식 오류"); return { productId: p.productId, amountKrw: Number(p.amountKrw), observedDate: p.observedDate, ids: ids(p.evidenceIds), dateIds: ids(p.dateEvidenceIds) }; });
  const references: EvidenceReferences = { documentHash: documentHash(document), shop, address, summary, advertisement, adStatus: raw.adStatus as EvidenceReferences["adStatus"], products, prices: prices.map(({ productId, ids, dateIds }) => ({ productId, ids, dateIds })) };
  return {
    shopNameQuote: quote(shop), addressQuote: quote(address), summary: raw.summary as string | null, summaryQuote: summary.length ? quote(summary) : null,
    sponsored: raw.adStatus !== "not_detected", products: products.map(p => ({ productId: p.productId, nameQuote: quote(p.ids) })),
    prices: prices.map(p => ({ productId: p.productId, amountKrw: p.amountKrw, observedDate: p.observedDate, quote: quote(p.ids), dateQuote: quote(p.dateIds) })), evidence: references,
  };
}

export function evidenceQuotesValid(document: SourceDocument, extraction: Extraction): boolean {
  const e = extraction.evidence;
  if (!e) return true;
  if (e.documentHash !== documentHash(document)) return false;
  try {
    const rebuilt = materializeEvidence(document, { version: 2, shopEvidenceIds: e.shop, addressEvidenceIds: e.address, summaryEvidenceIds: e.summary, adEvidenceIds: e.advertisement, adStatus: e.adStatus, summary: extraction.summary,
      products: e.products.map(p => ({ productId: p.productId, evidenceIds: p.ids })),
      prices: extraction.prices.map(p => { const refs = e.prices.find(r => r.productId === p.productId); return { ...p, amountKrw: p.amountKrw, evidenceIds: refs?.ids, dateEvidenceIds: refs?.dateIds }; }),
    });
    return rebuilt.shopNameQuote === extraction.shopNameQuote && rebuilt.addressQuote === extraction.addressQuote && rebuilt.summaryQuote === extraction.summaryQuote && JSON.stringify(rebuilt.products) === JSON.stringify(extraction.products) && JSON.stringify(rebuilt.prices) === JSON.stringify(extraction.prices);
  } catch { return false; }
}
