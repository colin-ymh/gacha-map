import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const code = ts.transpileModule(readFileSync(new URL("../../supabase/functions/support-nts-check/handler.ts", import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const config = { supabaseUrl: "https://epcsyfirxeqzjfnltcai.supabase.co", serviceRoleKey: "server-fixture", ntsServiceKey: "fake+/key==" };

function fixture() {
  const calls = [];
  const context = vm.createContext({ exports: {}, Response, URL, AbortSignal, fetch: async (url, options) => {
    calls.push({ url, options });
    const status = url.pathname.endsWith("/status");
    return Response.json({ status_code: "OK", data: [{ b_no: "0000000000", ...(status ? { b_stt_cd: "" } : { valid: "02" }) }] });
  } });
  vm.runInContext(code, context);
  return { handle: context.exports.handleNtsCheck, context, calls };
}
function request(body = "{}", key = config.serviceRoleKey) {
  return new Request("https://example.invalid", { method: "POST", body, headers: { Authorization: `Bearer ${key}` } });
}

test("requires server credentials and the exact development project before calling NTS", async () => {
  const { handle, calls } = fixture();
  assert.equal((await handle(request("{}", "anon"), config)).status, 401);
  assert.equal((await handle(request(), { ...config, serviceRoleKey: "" })).status, 401);
  assert.equal((await handle(request(), { ...config, supabaseUrl: "https://production.supabase.co" })).status, 403);
  assert.equal((await handle(request(), { ...config, ntsServiceKey: "" })).status, 503);
  assert.equal((await handle(new Request("https://example.invalid", { headers: { Authorization: `Bearer ${config.serviceRoleKey}` } }), config)).status, 405);
  assert.equal(calls.length, 0);
});

test("accepts no customer data and sends only fixed fictitious records with one key encoding", async () => {
  const { handle, calls } = fixture();
  assert.equal((await handle(request('{"b_no":"1234567891"}'), config)).status, 400);
  assert.equal(calls.length, 0);
  const result = await handle(request(), config);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.equal((await result.json()).connected, true);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.url.origin, "https://api.odcloud.kr");
    assert.equal(call.url.searchParams.get("serviceKey"), config.ntsServiceKey);
    assert.equal(call.options.redirect, "error");
    const body = JSON.parse(call.options.body);
    assert.deepEqual(body, call.url.pathname.endsWith("/status") ? { b_no: ["0000000000"] } : {
      businesses: [{ b_no: "0000000000", start_dt: "20000101", p_nm: "QA TEST" }],
    });
  }
});

test("a dashboard gateway JWT still requires the separate exact server credential", async () => {
  const { handle, calls } = fixture();
  const invalid = request("{}", "gateway-token");
  invalid.headers.set("x-support-admin-key", "wrong");
  assert.equal((await handle(invalid, config)).status, 401);
  assert.equal(calls.length, 0);
  const valid = request("{}", "gateway-token");
  valid.headers.set("x-support-admin-key", config.serviceRoleKey);
  assert.equal((await handle(valid, config)).status, 200);
  const named = request("{}", "gateway-token");
  named.headers.set("x-support-admin-key", "sb_secret_test_fixture");
  assert.equal((await handle(named, { ...config, serviceRoleKey: "", secretKeys: ["sb_secret_test_fixture"] })).status, 200);
  const apiKeyRequest = request("{}", "gateway-token");
  apiKeyRequest.headers.set("apikey", "sb_secret_test_fixture");
  assert.equal((await handle(apiKeyRequest, { ...config, serviceRoleKey: "", secretKeys: ["sb_secret_test_fixture"] })).status, 200);
});

test("API activation errors and network failures remain connection failures without leaking the key", async () => {
  for (const mode of ["activation", "network", "bad-json"]) {
    const { handle, context } = fixture();
    context.fetch = async () => {
      if (mode === "network") throw new Error(`secret URL ${config.ntsServiceKey}`);
      return mode === "activation" ? new Response(config.ntsServiceKey, { status: 403 }) : new Response("not-json");
    };
    const result = await handle(request(), config);
    assert.equal(result.status, 502);
    const text = await result.text();
    assert.equal(text.includes(config.ntsServiceKey), false);
    assert.equal(JSON.parse(text).connected, false);
  }
});

test("wrong business rows, unknown provider statuses, and unexpected matches cannot pass", async () => {
  for (const data of [
    { status_code: "OK", data: [{ b_no: "1234567891", b_stt_cd: "", valid: "02" }] },
    { status_code: "ERROR", data: [{ b_no: "0000000000", b_stt_cd: "", valid: "02" }] },
    { status_code: "OK", data: [{ b_no: "0000000000", b_stt_cd: "01", valid: "01" }] },
    { status_code: "OK", data: [] },
  ]) {
    const { handle, context } = fixture();
    context.fetch = async () => Response.json(data);
    assert.equal((await handle(request(), config)).status, 502);
  }
});
