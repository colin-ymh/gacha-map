import assert from "node:assert/strict";
import { webcrypto, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const code = ts.transpileModule(readFileSync(new URL("../../supabase/functions/support-intake/handler.ts", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const token = "a".repeat(64);
const config = {
  tokenDigest: createHash("sha256").update(token).digest("hex"),
  supabaseUrl: "https://fixture.supabase.co",
  serviceRoleKey: "server-only-fixture",
};
const since = "2026-11-19T00:00:00.123456+00:00";
const id = "10000000-0000-4000-8000-000000000000";

function fixture() {
  const calls = [];
  const context = vm.createContext({ exports: {}, Response, URL, TextEncoder, AbortSignal, crypto: webcrypto,
    fetch: async (url, options) => {
      calls.push({ url, options });
      return Response.json([{ id, created_at: since, type: "claim_shop", report_type: "closed", content: "private" }]);
    },
  });
  vm.runInContext(code, context);
  return { handle: context.exports.handleSupportIntake, calls, context };
}

function request(source = "report", extra = {}, auth = token) {
  return new Request(`https://fixture.supabase.co/functions/v1/support-intake?${new URLSearchParams({ source, since, ...extra })}`, {
    headers: { Authorization: `Bearer ${auth}` },
  });
}

test("requires the dedicated bearer token and validates cursors before database reads", async () => {
  const { handle, calls } = fixture();
  assert.equal((await handle(request("report", {}, "b".repeat(64)), config)).status, 401);
  assert.equal((await handle(request("report", { afterId: "x,or(foo)" }), config)).status, 400);
  assert.equal((await handle(request(), { ...config, tokenDigest: "" })).status, 401);
  assert.equal(calls.length, 0);
});

test("returns only metadata for both sources and preserves microsecond cursors", async () => {
  const { handle, calls } = fixture();
  for (const [source, kind, table] of [["report", "closed", "reports"], ["application", "claim_shop", "shop_owner_applications"]]) {
    const response = await handle(request(source, { afterId: id }), config);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), { events: [{ id, createdAt: since, kind }] });
    const call = calls.at(-1);
    assert.equal(call.url.pathname, `/rest/v1/${table}`);
    assert.equal(call.url.searchParams.get("or"), `(created_at.gt.${since},and(created_at.eq.${since},id.gt.${id}))`);
    assert.equal(call.options.headers.apikey, config.serviceRoleKey);
  }
});

test("database failures return a retryable status without exposing backend errors", async () => {
  const { handle, context } = fixture();
  context.fetch = async () => { throw new Error("private backend details"); };
  const response = await handle(request(), config);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Source unavailable" });
});
