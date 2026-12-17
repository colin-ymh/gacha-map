import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, writeFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import type { ResearchCache } from "./research";
import { RESEARCH_POLICY_VERSION } from "./policy";

// 공개 원문·추출 결과만 저장한다. 키/HTTP 헤더/환경값은 저장하지 않는다.
export function createResearchCache(directory: string, now = () => Date.now(), ttlMs = 86_400_000): ResearchCache & { prune(): Promise<void> } {
  const file = (key: string) => join(directory, `${createHash("sha256").update(`${RESEARCH_POLICY_VERSION}:${key}`).digest("hex")}.json`);
  return {
    async prune() {
      const entries = await readdir(directory).catch(() => [] as string[]);
      for (const entry of entries.filter(name => /^[a-f0-9]{64}\.json$/.test(name))) {
        try {
          const path = join(directory, entry);
          const record = JSON.parse(await readFile(path, "utf8"));
          if (record.namespace === "gacha-community-research" && Number.isFinite(record.expiresAt) && record.expiresAt <= now()) await unlink(path);
        } catch { /* 읽을 수 없는 파일은 삭제하지 않는다. */ }
      }
    },
    async get(key) {
      try {
        const path = file(key);
        const record = JSON.parse(await readFile(path, "utf8"));
        if (record.namespace !== "gacha-community-research") return null;
        if (!Number.isFinite(record.expiresAt) || record.expiresAt <= now() || record.createdAt > now()) { await unlink(path); return null; }
        return record.value ?? null;
      } catch { return null; }
    },
    async set(key, value) {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const destination = file(key), temporary = `${destination}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify({ namespace: "gacha-community-research", createdAt: now(), expiresAt: now() + ttlMs, value }), { flag: "wx", mode: 0o600 });
        await rename(temporary, destination);
      } finally { await unlink(temporary).catch(() => undefined); }
    },
  };
}
