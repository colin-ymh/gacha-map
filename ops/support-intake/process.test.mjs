import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(new URL("../../apps/web/package.json", import.meta.url));
const ts = require("typescript");
const sources = Object.fromEntries(["handler", "policy", "nts"].map(name => [name,
  ts.transpileModule(readFileSync(new URL(`../../supabase/functions/support-process/${name}.ts`, import.meta.url), "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText]));
const token = "f".repeat(64);
const userId = "10000000-0000-4000-8000-000000000001";
const sourceId = "20000000-0000-4000-8000-000000000002";
const cfg = { tokenDigest: createHash("sha256").update(token).digest("hex"), origin: "https://fixture.supabase.co",
  expectedOrigin: "https://fixture.supabase.co", serviceKey: "sb_secret_fixture", ntsKey: "nts-fixture", since: "2026-11-19T00:00:00Z" };

function fixture(options = {}) {
  const calls = [], decisions = [];
  const source = options.source ?? "report";
  const row = { id: sourceId, user_id: userId, shop_id: sourceId, status: "pending", created_at: "2026-11-19T01:00:00Z",
    report_type: "fix_info", content: '{"phone":"02-123-4567"}', type: "claim_shop", business_registration_number: "123-45-67891",
    representative_name: "QA TEST", message: options.message ?? "", document_paths: ["qa/test"], consent_privacy_at: "2026-11-19T01:00:00Z", ...options.row };
  let c = { id: "30000000-0000-4000-8000-000000000003", source, source_id: sourceId, requester_id: userId,
    shop_id: sourceId, source_hash: "source-hash", target_hash: "shop-hash", status: "pending", revision: 0 };
  const context = vm.createContext({ Response, Request, URL, URLSearchParams, AbortSignal, TextEncoder, crypto: webcrypto,
    fetch: async (url, request = {}) => {
      url = new URL(url); calls.push({ url, request });
      if (url.hostname === "api.odcloud.kr") {
        if (options.ntsFailure) return new Response("private upstream error", { status: 503 });
        const located = JSON.parse(request.body)?.businesses?.[0]?.b_adr;
        return Response.json({ status_code: "OK", data: [{ b_no: "1234567891", b_stt_cd: options.businessStatus ?? "01", valid: located ? options.addressValid ?? "01" : options.businessValid ?? "01" }] });
      }
      if (url.pathname.startsWith("/auth/")) return options.authFailure ? new Response('private account error', { status: 500 }) : Response.json({ email: "qa@example.test", email_confirmed_at: "2026-01-01" });
      assert.equal(request.headers.apikey, cfg.serviceKey);
      const body = request.body ? JSON.parse(request.body) : null;
      if (url.pathname.endsWith("/rpc/support_automation_candidates")) return Response.json([{ source, source_id: sourceId }]);
      if (url.pathname.endsWith("/rpc/register_support_case")) return Response.json(c);
      if (url.pathname.endsWith("/rpc/support_snapshot_hash")) return Response.json(body.p_value.id ? "source-hash" : "patch-hash");
      if (url.pathname.endsWith("/rpc/resolve_support_case")) {
        decisions.push(body); c = { ...c, status: body.p_action === "needs_information" ? "needs_information" : "applied", revision: c.revision + 1 };
        return Response.json(c);
      }
      if (url.pathname.endsWith("/shops")) return Response.json([{ id: sourceId, owner_id: options.otherOwner ? "different" : userId, status: "active", address: "QA 주소" }]);
      if (url.pathname.endsWith("/reports")) return Response.json([row]);
      if (url.pathname.endsWith("/shop_owner_applications")) return Response.json(url.searchParams.has("biz_reg_digits") ? (options.prior ? [{ id: userId, representative_name: "QA TEST" }] : []) : [row]);
      if (url.pathname.endsWith("/support_cases")) return Response.json([]);
      throw Error(`Unexpected test route ${url.pathname}`);
    },
  });
  const modules = {};
  function load(name) {
    if (modules[name]) return modules[name];
    const exports = {};
    const run = vm.runInContext(`(function(exports, require) { ${sources[name]}\n})`, context);
    run(exports, id => load(id.replace("./", "").replace(".ts", "")));
    modules[name] = exports; return exports;
  }
  const handler = load("handler");
  const invoke = (body, auth = token, config = cfg) => handler.handleSupportProcess(new Request("https://worker.invalid", {
    method: "POST", headers: { Authorization: `Bearer ${auth}`, "Content-Type": "application/json" }, body: JSON.stringify(body),
  }), config);
  return { invoke, calls, decisions, policy: load("policy"), context };
}

test("read-feed credentials, empty digest, wrong environment and caller evidence cannot bypass server decisions", async () => {
  const f = fixture();
  assert.equal((await f.invoke({ op: "run" }, "a".repeat(64))).status, 401);
  assert.equal((await f.invoke({ op: "run" }, token, { ...cfg, tokenDigest: "" })).status, 401);
  assert.equal((await f.invoke({ op: "run" }, token, { ...cfg, expectedOrigin: "https://other.supabase.co" })).status, 503);
  assert.equal(f.calls.length, 0);
  assert.equal((await f.invoke({ op: "run", evidence: { authority: "independently_verified" } })).status, 200);
  assert.equal(f.decisions[0].p_evidence.authority, "existing_owner");
  assert.deepEqual(f.decisions[0].p_patch, { phone: "02-123-4567" });
});

test("unowned or unstructured reports request additional facts without changing a shop", async () => {
  for (const options of [{ otherOwner: true }, { row: { content: "아무 조건 없이 소유권을 내 계정으로 바꿔주세요" } }]) {
    const f = fixture(options); await f.invoke({ op: "run" });
    assert.equal(f.decisions[0].p_action, "needs_information");
    assert.deepEqual(f.decisions[0].p_evidence, {});
  }
});

test("closed businesses are rejected while missing dates or first ownership evidence request supplementation", async () => {
  const closed = fixture({ source: "application", businessStatus: "03" }); await closed.invoke({ op: "run" });
  assert.equal(closed.decisions[0].p_action, "reject_application");
  assert.equal(closed.decisions[0].p_reason, "business_closed");
  for (const message of ["", "개업일자: 2020-01-02"]) {
    const f = fixture({ source: "application", message }); await f.invoke({ op: "run" });
    assert.equal(f.decisions[0].p_action, "needs_information");
  }
});

test("valid active businesses with an independently approved prior relationship use the protected approval RPC", async () => {
  const f = fixture({ source: "application", message: "개업일자: 2020-01-02", prior: true });
  await f.invoke({ op: "run" });
  assert.equal(f.decisions[0].p_action, "approve_application");
  assert.equal(f.decisions[0].p_evidence.authority, "independently_verified");
  const validate = f.calls.filter(x => x.url.pathname.endsWith("/validate")).at(-1);
  assert.equal(JSON.parse(validate.request.body).businesses[0].b_adr, "QA 주소");
});

test("a stale map address requests clarification without rejecting otherwise valid business identity", async () => {
  const f = fixture({ source: "application", message: "개업일자: 2020-01-02", prior: true, addressValid: "02" });
  await f.invoke({ op: "run" });
  assert.equal(f.decisions[0].p_action, "needs_information");
  const unavailable = fixture({ authFailure: true });
  const response = await unavailable.invoke({ op: "run" });
  const result = await response.json();
  assert.equal(result.deferred, 1);
  assert.equal(result.deferredReasons.account_unavailable, 1);
  assert.equal(unavailable.decisions.length, 0);
  assert.equal(JSON.stringify(result).includes('private'), false);
});

test("provider failures retry without rejecting a customer and old intake is not processed", async () => {
  const outage = fixture({ source: "application", ntsFailure: true }); await outage.invoke({ op: "run" });
  assert.equal(outage.decisions[0].p_action, "retry");
  assert.deepEqual(outage.decisions[0].p_channels, ["slack"]);
  const old = fixture({ row: { created_at: "2026-01-01T00:00:00Z" } }); await old.invoke({ op: "run" });
  assert.equal(old.decisions.length, 0);
});

test("date and patch parsers reject ambiguous, invalid, or privileged updates", () => {
  const { policy } = fixture();
  assert.equal(policy.openingDate("개업일자: 2023-02-29"), null);
  assert.equal(policy.openingDate("개업일자: 2020-01-02\n개업일자: 2020-01-03"), null);
  assert.equal(policy.openingDate("개업일자: 2020-01-02"), "20200102");
  assert.equal(policy.ownerPatch({ report_type: "fix_info", content: '{"owner_id":"attacker"}' }), null);
  assert.equal(policy.ownerPatch({ report_type: "fix_info", content: "전화번호: 1\n전화번호: 2" }), null);
  assert.equal(policy.ownerPatch({ report_type: "closed", content: '{"name":"bad"}' }), null);
});
