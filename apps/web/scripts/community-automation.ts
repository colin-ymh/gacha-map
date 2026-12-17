import { readFile, writeFile, open, unlink, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { buildPlan, canonicalSourceUrl, parseConfig, parseResearch } from "../src/lib/community-automation/planner";
import { discoverBlogs, getNaverCredentials } from "../src/lib/community-automation/discovery";
import { runPlan } from "../src/lib/community-automation/runner";
import { createActivityStore } from "../src/lib/community-automation/supabase-store";
import { createNaverReader, parseNaverArticle } from "../src/lib/community-automation/source-reader";
import { parseResearchRequest, researchSources } from "../src/lib/community-automation/research";
import { createResearchModel, getResearchModelName } from "../src/lib/community-automation/research-model";
import { createResearchCache } from "../src/lib/community-automation/cache";
import { buildExternalPriceProposals, parsePriceCatalog } from "../src/lib/community-automation/external-prices";

class CliConfigurationError extends Error {}

const HELP = `사용법 (apps/web에서 실행):
  pnpm exec tsx scripts/community-automation.ts discover --query '매장명 지점명 가챠' --output /private/tmp/blog-candidates.json
  pnpm exec tsx scripts/community-automation.ts research --input 조사대상.json --model 사용가능한모델ID --output /private/tmp/research.json
  pnpm exec tsx scripts/community-automation.ts prices --input 조사대상.json --catalog 활성상품.json --model 사용가능한모델ID --output /private/tmp/prices.json
  pnpm exec tsx scripts/community-automation.ts research --input 조사대상.json --documents 원문HTML모음.json --model 사용가능한모델ID --output /private/tmp/research.json
  pnpm exec tsx scripts/community-automation.ts plan --input 조사.json --config 계정.json --output /private/tmp/community-plan.json
  pnpm exec tsx scripts/community-automation.ts apply --input 조사.json --config 계정.json --output /private/tmp/community-apply.json --confirm-project 프로젝트ref

discover: NAVER_CLIENT_ID / NAVER_CLIENT_SECRET 또는 COMMUNITY_NAVER_CLIENT_ID / COMMUNITY_NAVER_CLIENT_SECRET 필요.
research: 기존 OPENAI_API_KEY 필요. 온라인 검색 시 discover 자격증명도 필요.
모델은 --model, COMMUNITY_RESEARCH_MODEL, OPENAI_TRANSLATION_MODEL 순서로 선택합니다.
원문 HTML 모음은 {"version":1,"documents":[{"url":"원문URL","html":"확보한HTML"}]} 형식입니다.
prices: 활성 카탈로그와 대조하여 출처가 있는 1회 가격 후보만 저장합니다. 게시/DB 쓰기 없음.
plan: 네트워크/DB 연결 없는 dry-run. 샘플은 docs/examples/community-automation/ 참고.
apply: COMMUNITY_SUPABASE_URL / COMMUNITY_SUPABASE_SERVICE_ROLE_KEY 필요.
실행안/결과 파일은 덮어쓰지 않습니다. 실행마다 새 경로를 지정하세요.
research는 정확도순/최신순 검색을 함께 평가하고 매장별로 번갈아 조사합니다.
캐시는 기본 시스템 임시 폴더에 24시간 보관하며 --cache-dir로 위치를 지정할 수 있습니다.
.env 파일은 자동으로 읽거나 변경하지 않습니다.`;

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help") { console.log(HELP); return; }
  if (!["discover", "research", "prices", "plan", "apply"].includes(command)) throw new Error("지원하지 않는 명령입니다. --help를 확인하세요.");
  const options = new Map<string, string>();
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i];
    const value = args[i + 1];
    if (!["--query", "--output", "--input", "--config", "--confirm-project", "--model", "--documents", "--cache-dir", "--catalog"].includes(key) || !value || value.startsWith("--") || options.has(key)) throw new Error("명령 인자를 확인하세요.");
    options.set(key, value);
  }
  const required = (key: string) => {
    const value = options.get(key);
    if (!value) throw new Error(`${key} 인자가 필요합니다.`);
    return value;
  };
  const output = required("--output");
  const save = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  if (command === "research" || command === "prices") {
    const request = parseResearchRequest(JSON.parse(await readFile(required("--input"), "utf8")));
    const priceCatalog = command === "prices" ? parsePriceCatalog(JSON.parse(await readFile(required("--catalog"), "utf8"))) : undefined;
    let model: string;
    try { model = getResearchModelName(process.env, options.get("--model")); }
    catch { throw new CliConfigurationError("--model, COMMUNITY_RESEARCH_MODEL 또는 OPENAI_TRANSLATION_MODEL로 조사 모델을 명시하세요."); }
    if (!process.env.OPENAI_API_KEY) throw new CliConfigurationError("현재 프로세스에 OPENAI_API_KEY가 없습니다. CLI는 .env를 자동으로 읽지 않습니다.");
    const documents = new Map<string, string>();
    const localFile = options.get("--documents");
    if (!localFile && request.targets.some(t => !t.urls?.length)) {
      try { getNaverCredentials(); }
      catch { throw new CliConfigurationError("온라인 검색에 NAVER_CLIENT_ID/NAVER_CLIENT_SECRET 또는 COMMUNITY_NAVER_CLIENT_ID/COMMUNITY_NAVER_CLIENT_SECRET이 필요합니다."); }
    }
    if (localFile) {
      if ((await stat(localFile)).size > 12_000_000) throw new Error("로컬 원문 모음은 최대 12MB입니다.");
      const local: unknown = JSON.parse(await readFile(localFile, "utf8"));
      if (!local || typeof local !== "object" || !("version" in local) || local.version !== 1 || !("documents" in local) || !Array.isArray(local.documents) || local.documents.length > 10) throw new Error("로컬 원문 모음 형식이 올바르지 않습니다.");
      for (const doc of local.documents) {
        if (!doc || typeof doc !== "object" || typeof doc.url !== "string" || typeof doc.html !== "string" || Buffer.byteLength(doc.html) > 1_000_000) throw new Error("로컬 원문 항목을 확인하세요.");
        const url = canonicalSourceUrl(doc.url);
        if (documents.has(url)) throw new Error("로컬 원문 URL이 중복되었습니다.");
        documents.set(url, doc.html);
      }
    }
    const reader = createNaverReader();
    const cache = createResearchCache(options.get("--cache-dir") ?? join(tmpdir(), "gacha-community-research-cache"));
    await cache.prune();
    if (localFile) for (const target of request.targets) if (!target.urls?.length) target.urls = [...documents.keys()];
    const result = await researchSources(request, {
      model: createResearchModel(model),
      priceCatalog,
      cache,
      search: localFile ? async () => [...documents.keys()].map(url => ({ url, title: "로컬 원문", snippet: "", authorUrl: "", publishedDate: "", collectedAt: new Date().toISOString(), reviewed: false as const }))
        : (query, sort) => discoverBlogs(query, getNaverCredentials(), fetch, sort),
      read: localFile ? async url => {
        const html = documents.get(url);
        if (!html) throw new Error("로컬 원문이 없습니다.");
        return parseNaverArticle(url, html);
      } : async url => {
        const cached = await cache.get(`document:${url}`);
        if (cached && typeof cached === "object" && "url" in cached && cached.url === url && "text" in cached && typeof cached.text === "string" && "publishedAt" in cached && "collectedAt" in cached) return cached as Awaited<ReturnType<typeof reader>>;
        const document = await reader(url);
        await cache.set(`document:${url}`, document);
        return document;
      },
    });
    const priceResult = command === "prices" ? buildExternalPriceProposals(result) : undefined;
    await save(output, priceResult ?? result);
    if (priceResult) console.log(`가격 반영 후보 ${priceResult.proposals.length}건, 가격 보류 ${priceResult.held.length}건.`);
    const failed = result.research.audits.filter(a => a.status === "failed").length;
    console.log(`원문 조사 ${result.research.attemptedDocuments}건, 채택 ${result.sources.length}건, 실패 ${failed}건, 모델 호출 ${result.research.modelCalls}회. 게시/DB 쓰기 없음.`);
    const tokens = result.research.usage?.reduce((sum, u) => ({ input: sum.input + u.inputTokens, output: sum.output + u.outputTokens, cached: sum.cached + u.cachedInputTokens }), { input: 0, output: 0, cached: 0 });
    if (tokens) console.log(`응답 usage 합계: 입력 ${tokens.input}, 출력 ${tokens.output}, 캐시 입력 ${tokens.cached}토큰.`);
    if (!result.sources.length && failed) process.exitCode = 1;
    return;
  }
  if (command === "discover") {
    const candidates = await discoverBlogs(required("--query"), getNaverCredentials());
    await save(output, { query: required("--query"), candidates });
    console.log(`조사 후보 ${candidates.length}개 저장. 원문/매장 연결 검수 후 입력을 작성하세요.`);
    return;
  }
  const input = parseResearch(JSON.parse(await readFile(required("--input"), "utf8")));
  const config = parseConfig(JSON.parse(await readFile(required("--config"), "utf8")));
  const plan = buildPlan(input, config);
  if (command === "plan") {
    await save(output, plan);
    console.log(`dry-run: 후보 활동 ${plan.actions.length}개, 제외 근거 ${plan.skipped.length}개. DB 쓰기 없음.`);
    return;
  }
  const projectRef = required("--confirm-project");
  const url = new URL(process.env.COMMUNITY_SUPABASE_URL ?? "");
  const key = process.env.COMMUNITY_SUPABASE_SERVICE_ROLE_KEY;
  if (!/^[a-z0-9]{20}$/.test(projectRef) || url.origin !== `https://${projectRef}.supabase.co` || url.pathname !== "/" || url.search || url.hash || url.username || url.password) throw new Error("명시한 프로젝트와 Supabase URL이 일치하지 않습니다.");
  if (!key) throw new Error("서버 전용 Supabase 키가 필요합니다.");
  const lockPath = join(tmpdir(), `gacha-community-${projectRef}.lock`);
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch { throw new Error("동일 프로젝트 실행 잠금이 있습니다. 실행 중인 프로세스를 확인하세요."); }
  try {
    await lock.writeFile(String(process.pid));
    // 공개 데이터에 쓰기 전에 근거/계정/목적 프로젝트를 로컬에 보존한다.
    await save(output, { projectRef, ...plan });
    // 결과 경로도 쓰기 전에 예약한다. 기존 결과 파일 때문에 반영 후 실패하지 않게 한다.
    const resultFile = await open(`${output}.result.json`, "wx", 0o600);
    try {
      const client = createClient(url.origin, key, { auth: { persistSession: false, autoRefreshToken: false } });
      const results = await runPlan(plan, createActivityStore(client), true);
      await resultFile.writeFile(JSON.stringify({ projectRef, finishedAt: new Date().toISOString(), results }, null, 2) + "\n");
      const inserted = results.filter(r => r.status === "inserted").length;
      const failed = results.filter(r => r.status === "failed").length;
      console.log(`반영 ${inserted}개, 실패 ${failed}개, 건너뜀 ${results.filter(r => r.status === "skipped").length}개.`);
      if (failed) process.exitCode = 1;
    } finally {
      await resultFile.close();
    }
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

main().catch(error => {
  if (error instanceof CliConfigurationError) {
    console.error(error.message);
    process.exitCode = 1;
    return;
  }
  // SDK/파일/환경 오류 원문에 비밀값이 섞이지 않도록 일반 메시지만 출력한다.
  console.error("커뮤니티 자동화 실패. 입력, 파일 경로, API 권한, 프로젝트 지정 및 실행 잠금을 확인하세요. --help로 사용법을 볼 수 있습니다.");
  process.exitCode = 1;
});
