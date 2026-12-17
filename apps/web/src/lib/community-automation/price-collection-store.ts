import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, unlink, chmod, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalSourceUrl } from "./planner";
import type { SourceDocument } from "./source-reader";
import type { PriceSourceQueueItem } from "./price-source-collection";

export interface TrackedPriceSource {
  blogId: string;
  targetIds: string[];
  tracking: boolean;
  note: string;
}
interface PricePostState {
  url: string;
  targetIds: string[];
  status: "read" | "analyzed" | "failed";
  attempts: number;
  updatedAt: string;
}
export interface PriceCollectionState {
  version: 1;
  sources: TrackedPriceSource[];
  posts: PricePostState[];
}
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const BLOG_ID = /^[\w-]{2,64}$/;
const validUrl = (url: unknown): url is string => typeof url === "string" && /^https:\/\/blog\.naver\.com\/[\w-]{2,64}\/\d+$/.test(url);
const key = (url: string) => createHash("sha256").update(url).digest("hex");
const idsValid = (ids: unknown): ids is string[] => Array.isArray(ids) && ids.length > 0 && ids.length <= 20 && ids.every(id => typeof id === "string" && UUID.test(id)) && new Set(ids).size === ids.length;

function readFailureCode(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/robots/.test(message)) return "document_robots_blocked";
  if (/발행|날짜/.test(message)) return "document_publication_invalid";
  if (/크기/.test(message)) return "document_too_large";
  if (/본문|제목|근거/.test(message)) return "document_body_invalid";
  if (/HTML/.test(message)) return "document_access_failed";
  if (/fetch|timeout|network/i.test(message) || (error instanceof Error && /Timeout|Abort/.test(error.name))) return "document_network_failed";
  return "document_read_failed";
}

export function parsePriceCollectionState(raw: unknown): PriceCollectionState {
  const s = raw as PriceCollectionState | null;
  if (!s || s.version !== 1 || !Array.isArray(s.sources) || !Array.isArray(s.posts)
    || s.sources.some(x => !x || typeof x.blogId !== "string" || !BLOG_ID.test(x.blogId) || !idsValid(x.targetIds) || typeof x.tracking !== "boolean" || typeof x.note !== "string" || x.note.length > 1000)
    || s.posts.some(x => !x || !validUrl(x.url) || !idsValid(x.targetIds) || !["read", "analyzed", "failed"].includes(x.status) || !Number.isInteger(x.attempts) || x.attempts < 1 || x.attempts > 2 || !Number.isFinite(Date.parse(x.updatedAt)))
    || new Set(s.sources.map(x => x.blogId)).size !== s.sources.length || new Set(s.posts.map(x => x.url)).size !== s.posts.length) throw new Error("가격 수집 이력이 손상되었습니다. 백업을 확인하세요.");
  return s;
}

function validateDocument(doc: SourceDocument, url: string) {
  if (!doc || doc.url !== url || typeof doc.text !== "string" || doc.text.length < 80 || doc.text.length > 20_000 || typeof doc.title !== "string"
    || !Number.isFinite(Date.parse(doc.publishedAt)) || !Number.isFinite(Date.parse(doc.collectedAt))) throw new Error("저장된 원문 근거가 손상되었습니다. 자동 재수집하지 않습니다.");
  const limit = doc.bodyTextLength ?? doc.text.length;
  if (!Number.isInteger(limit) || limit < 0 || limit > doc.text.length
    || (doc.imageLocations !== undefined && (!Array.isArray(doc.imageLocations) || doc.imageLocations.length > 60 || doc.imageLocations.some(p => !p || !doc.images?.includes(p.url) || !Number.isInteger(p.offset) || p.offset < 0 || p.offset > limit)))
    || (doc.placeLocations !== undefined && (!Array.isArray(doc.placeLocations) || doc.placeLocations.length > 40 || doc.placeLocations.some(p => !p || !doc.places?.some(place => place.placeId === p.placeId) || !Number.isInteger(p.offset) || p.offset < 0 || p.offset > limit)))) throw new Error("저장된 원문 위치 근거가 손상되었습니다. 자동 재수집하지 않습니다.");
}

export async function withPriceCollectionStore<T>(directory: string, action: (store: PriceCollectionStore) => Promise<T>): Promise<T> {
  const dir = resolve(directory);
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700);
  const lockPath = resolve(dir, "collection.lock");
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch { throw new Error("가격 수집 잠금이 있습니다. 실행 프로세스를 확인하세요."); }
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    const store = new PriceCollectionStore(dir);
    await store.load();
    return await action(store);
  } finally { await lock.close(); await unlink(lockPath); }
}

export class PriceCollectionStore {
  state: PriceCollectionState = { version: 1, sources: [], posts: [] };
  constructor(readonly directory: string) {}

  async load() {
    const raw = await this.readJson("state.json");
    if (raw !== undefined) this.state = parsePriceCollectionState(raw);
    else if ((await readdir(this.directory)).some(name => /\.(?:document|analysis)\.json$/.test(name))) throw new Error("근거 파일의 처리 이력이 없습니다. 이력을 복구한 뒤 실행하세요.");
    for (const post of this.state.posts.filter(p => p.status === "failed")) {
      if (await this.readDocument(post.url)) await this.consume(post, async () => { throw new Error("복구 시 네트워크 요청 금지"); });
    }
  }
  async readJson(name: string): Promise<unknown | undefined> {
    if (!/^[a-zA-Z0-9._-]+\.json$/.test(name)) throw new Error("저장 파일 이름을 확인하세요.");
    let text: string;
    try { text = await readFile(resolve(this.directory, name), "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
    // JSON 손상을 미존재로 취급하면 처리 완료 글을 재요청하므로 그대로 실패시킨다.
    return JSON.parse(text);
  }
  async saveJson(name: string, value: unknown) {
    if (!/^[a-zA-Z0-9._-]+\.json$/.test(name)) throw new Error("저장 파일 이름을 확인하세요.");
    const file = resolve(this.directory, name);
    const temp = `${file}.${randomUUID()}.tmp`;
    const handle = await open(temp, "wx", 0o600);
    try { await handle.writeFile(JSON.stringify(value, null, 2) + "\n"); await handle.sync(); }
    finally { await handle.close(); }
    await rename(temp, file);
  }
  async persist() { await this.saveJson("state.json", this.state); }
  canRead(rawUrl: string) {
    const url = canonicalSourceUrl(rawUrl);
    const post = this.state.posts.find(p => p.url === url);
    return !post || (post.status === "failed" && post.attempts < 2);
  }
  async readDocument(url: string): Promise<SourceDocument | undefined> {
    if (!validUrl(url)) throw new Error("원문 URL을 확인하세요.");
    const doc = await this.readJson(`${key(url)}.document.json`) as SourceDocument | undefined;
    if (doc) validateDocument(doc, url);
    return doc;
  }
  async track(blogId: string, targetIds: string[], note: string) {
    const source = this.state.sources.find(s => s.blogId === blogId);
    if (!source || !idsValid(targetIds) || targetIds.some(id => !source.targetIds.includes(id)) || !note.trim() || note.length > 1000) throw new Error("읽은 출처와 연결된 매장 및 추적 사유를 확인하세요.");
    source.tracking = true; source.targetIds = [...targetIds]; source.note = note;
    await this.persist();
  }
  async consume(item: Pick<PriceSourceQueueItem, "url" | "targetIds">, reader: (url: string) => Promise<SourceDocument>) {
    if (!validUrl(item.url) || !idsValid(item.targetIds)) throw new Error("조사 원문/대상을 확인하세요.");
    let post = this.state.posts.find(p => p.url === item.url);
    if (post && post.status !== "failed") return { status: "skipped" as const, url: item.url, reason: "already_processed_or_retry_exhausted" };
    const orphan = await this.readDocument(item.url);
    if (!orphan && !this.canRead(item.url)) return { status: "skipped" as const, url: item.url, reason: "already_processed_or_retry_exhausted" };
    // 원문 저장 후 상태 저장 전 중단된 경우 파일을 복구하고 네트워크 요청은 하지 않는다.
    if (!orphan) {
      if (!post) { post = { url: item.url, targetIds: item.targetIds, status: "failed", attempts: 1, updatedAt: new Date().toISOString() }; this.state.posts.push(post); }
      else { post.attempts++; post.updatedAt = new Date().toISOString(); }
      await this.persist();
    }
    let doc: SourceDocument;
    try { doc = orphan ?? await reader(item.url); validateDocument(doc, item.url); }
    catch (error) {
      const reason = readFailureCode(error);
      await this.saveJson(`${key(item.url)}.failure.json`, { url: item.url, status: "failed", reason, attempts: post!.attempts });
      return { status: "failed" as const, url: item.url, reason };
    }
    await this.saveJson(`${key(item.url)}.document.json`, doc);
    if (!post) { post = { url: item.url, targetIds: item.targetIds, status: "read", attempts: 1, updatedAt: new Date().toISOString() }; this.state.posts.push(post); }
    post.status = "read"; post.updatedAt = new Date().toISOString();
    const blogId = new URL(item.url).pathname.split("/")[1];
    const source = this.state.sources.find(s => s.blogId === blogId);
    if (source) {
      if (!source.tracking) source.targetIds = [...new Set([...source.targetIds, ...item.targetIds])];
    } else this.state.sources.push({ blogId, targetIds: item.targetIds, tracking: false, note: "원문 읽기 완료. 추적 전 지점/가격 근거 검수 필요." });
    await this.persist();
    return { status: "read" as const, url: item.url, recovered: !!orphan, document: doc };
  }
  async saveAnalysis(url: string, analysis: unknown) {
    const post = this.state.posts.find(p => p.url === url);
    if (!post || post.status !== "read") throw new Error("분석할 새 원문이 없습니다.");
    await this.saveJson(`${key(url)}.analysis.json`, analysis);
    post.status = "analyzed"; post.updatedAt = new Date().toISOString(); await this.persist();
  }
}
