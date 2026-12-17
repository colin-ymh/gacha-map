import { openingDate, ownerPatch, resultMessage } from "./policy.ts";
import { checkBusiness } from "./nts.ts";

interface Config { tokenDigest: string; origin: string; expectedOrigin: string; serviceKey: string; ntsKey: string; since: string; }
interface Case { id: string; source: string; source_id: string; revision: number; status: string; reason_code: string; requester_id: string | null; shop_id: string | null; source_hash: string | null; target_hash: string | null; }
interface Delivery { id: string; case_id: string; revision: number; channel: string; status: string; claim_id: string; }
type Row = Record<string, unknown>;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const CONFLICTS = ["source_changed", "target_changed", "case_revision_conflict", "case_already_resolved", "source_not_pending", "application_not_pending"];
const NEEDS_INFO = ["possible_duplicate_shop", "shop_already_owned", "missing_coordinates", "coordinates_out_of_range", "new_shop_missing_fields", "invalid_biz_reg", "shop_not_active"];

function json(body: unknown, status = 200) { return Response.json(body, { status, headers: { "Cache-Control": "no-store" } }); }

export async function handleSupportProcess(request: Request, cfg: Config) {
  const auth = request.headers.get("authorization") ?? "";
  if (!/^[a-f0-9]{64}$/.test(cfg.tokenDigest) || !/^Bearer [a-f0-9]{64}$/.test(auth)) return json({ error: "Unauthorized" }, 401);
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(auth.slice(7)));
  const digest = Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2, "0")).join("");
  let mismatch = 0;
  for (let i = 0; i < 64; i++) mismatch |= digest.charCodeAt(i) ^ cfg.tokenDigest.charCodeAt(i);
  if (mismatch) return json({ error: "Unauthorized" }, 401);
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (!cfg.expectedOrigin || cfg.origin !== cfg.expectedOrigin || !Number.isFinite(Date.parse(cfg.since)) || !cfg.serviceKey) return json({ error: "Worker unavailable" }, 503);
  let input: Row;
  try { input = await request.json(); if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error(); }
  catch { return json({ error: "Invalid request" }, 400); }
  if (!["run", "external", "next", "ack", "defer", "supplement", "health"].includes(String(input.op))) return json({ error: "Invalid operation" }, 400);

  async function db<T>(path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { apikey: cfg.serviceKey, "Content-Type": "application/json" };
    if (cfg.serviceKey.startsWith("eyJ")) headers.Authorization = `Bearer ${cfg.serviceKey}`;
    const response = await fetch(`${cfg.origin}/rest/v1/${path}`, { method: body === undefined ? "GET" : "POST", headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: "error", signal: AbortSignal.timeout(10000) });
    if (!response.ok) {
      let message = "database_unavailable";
      try { const error = await response.json(); message = [...CONFLICTS, ...NEEDS_INFO].find(code => String(error.message).includes(code)) ??
        `db_${response.status}_${/^[A-Z0-9_]{1,12}$/.test(String(error.code)) ? error.code : 'unknown'}`; } catch { /* no upstream details in logs */ }
      throw new Error(message);
    }
    return response.json();
  }
  const rpc = <T>(name: string, body: unknown) => db<T>(`rpc/${name}`, body);
  async function record(source: string, id: string) { return rpc<Case>("register_support_case", { p_source: source, p_source_id: id }); }
  async function decide(c: Case, action: string, reason: string, channels: string[], patch: Row = {}, evidence: Row = {}) {
    if (c.status === action && (action === "needs_information" || action === "retry")) return c;
    return rpc<Case>("resolve_support_case", { p_case_id: c.id, p_expected_revision: c.revision, p_command_id: crypto.randomUUID(),
      p_action: action, p_reason: reason, p_patch: patch, p_evidence: evidence, p_channels: channels });
  }
  async function verifiedEmail(c: Case): Promise<string | null> {
    if (c.requester_id) {
      const headers: Record<string, string> = { apikey: cfg.serviceKey, Authorization: `Bearer ${cfg.serviceKey}` };
      const response = await fetch(`${cfg.origin}/auth/v1/admin/users/${c.requester_id}`, { headers, redirect: "error", signal: AbortSignal.timeout(10000) });
      if (!response.ok) throw new Error("account_unavailable");
      const user = await response.json();
      if (user.email_confirmed_at && typeof user.email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(user.email) && user.email.toLowerCase() !== "gachamap1120@gmail.com") return user.email;
    } else if (c.source === "report") {
      const rows = await db<Row[]>(`reports?select=reporter_contact&id=eq.${c.source_id}`);
      const contact = String(rows[0]?.reporter_contact ?? "").trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) && contact !== "gachamap1120@gmail.com") return contact;
    }
    return null;
  }

  async function process(source: string, id: string) {
    let c = await record(source, id);
    if (["applied", "rejected"].includes(c.status)) return;
    const table = source === "report" ? "reports" : "shop_owner_applications";
    let row = (await db<Row[]>(`${table}?select=*&id=eq.${id}`))[0];
    if (!row || row.status !== "pending" || Date.parse(String(row.created_at)) < Date.parse(cfg.since)) return;
    const hash = await rpc<string>("support_snapshot_hash", { p_value: row });
    if (hash !== c.source_hash) {
      c = await rpc<Case>("refresh_support_case", { p_case_id: c.id, p_expected_revision: c.revision, p_command_id: crypto.randomUUID() });
      row = (await db<Row[]>(`${table}?select=*&id=eq.${id}`))[0];
    }
    const channels = ["slack", ...(c.requester_id ? ["app"] : []), ...(await verifiedEmail(c) ? ["email"] : [])];
    const shop = c.shop_id ? (await db<Row[]>(`shops?select=*&id=eq.${c.shop_id}`))[0] : null;
    const evidence: Row = { source_hash: c.source_hash, checked_at: new Date().toISOString() };
    if (source === "report") {
      const patch = ownerPatch(row);
      if (patch && c.requester_id && shop?.owner_id === c.requester_id && shop.status === "active") {
        evidence.authority = "existing_owner";
        evidence.patch_hash = await rpc<string>("support_snapshot_hash", { p_value: patch });
        try { await decide(c, "apply_shop_patch", "verified_owner_change", channels, patch, evidence); return; }
        catch (error) { if (!(error instanceof Error) || ![...CONFLICTS, ...NEEDS_INFO].includes(error.message)) throw error; }
      }
      await decide(c, "needs_information", "missing_information", channels);
      return;
    }
    const date = openingDate(row.message);
    const address = String(row.type === "new_shop" ? row.address ?? "" : shop?.address ?? "").trim();
    const business = await checkBusiness(cfg.ntsKey, String(row.business_registration_number), String(row.representative_name), date, address || null);
    if (business.state === "unavailable") { await decide(c, "retry", "verification_unavailable", ["slack"]); return; }
    evidence.provider = "nts";
    evidence.business_status = business.state;
    if (business.valid !== null) evidence.business_valid = business.valid;
    if (business.state === "closed" || business.valid === false) {
      await decide(c, "reject_application", business.state === "closed" ? "business_closed" : "business_mismatch", channels, {}, evidence);
      return;
    }
    if (business.state === "active" && business.valid && business.addressMatched && address && date) {
      // A previously approved relationship is independent of the current request's claims.
      const query = new URLSearchParams({ select: "id,representative_name", user_id: `eq.${c.requester_id}`, status: "eq.approved",
        biz_reg_digits: `eq.${String(row.business_registration_number).replace(/\D/g, "")}`, limit: "10" });
      const prior = await db<Row[]>(`shop_owner_applications?${query}`);
      const authorized = prior.some(x => x.id !== id && String(x.representative_name).trim() === String(row.representative_name).trim());
      if (authorized && row.consent_privacy_at && Array.isArray(row.document_paths) && row.document_paths.length) {
        evidence.authority = "independently_verified";
        try { await decide(c, "approve_application", "verified_business", channels, {}, evidence); return; }
        catch (error) { if (!(error instanceof Error) || !NEEDS_INFO.includes(error.message)) throw error; }
      }
    }
    await decide(c, "needs_information", "missing_information", channels);
  }

  try {
    if (input.op === "health") {
      await db<Row[]>("support_cases?select=id&limit=0");
      return json({ ready: true, ntsConfigured: !!cfg.ntsKey, since: cfg.since });
    }
    if (input.op === "external") {
      if (!["form", "email"].includes(String(input.source)) || !/^[\w-]{1,512}$/.test(String(input.id))) return json({ error: "Invalid external receipt" }, 400);
      const c = await record(String(input.source), String(input.id));
      const result = await decide(c, "needs_information", "missing_information", ["slack"]);
      return json({ id: result.id, status: result.status });
    }
    if (input.op === "supplement") {
      if (!/^[a-f0-9]{10,32}$/.test(String(input.replyId)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(input.date)) ||
          typeof input.from !== "string" || input.from.length > 320) return json({ error: "Invalid supplement" }, 400);
      const rows = await db<Delivery[]>(`support_case_deliveries?select=*&channel=eq.email&status=eq.sent&external_id=eq.${input.replyId}&limit=1`);
      if (!rows.length) return json({ accepted: false });
      const c = (await db<Case[]>(`support_cases?select=*&id=eq.${rows[0].case_id}`))[0];
      if (!c || c.source !== "application" || ["applied", "rejected"].includes(c.status) ||
          (await verifiedEmail(c))?.toLowerCase() !== input.from.toLowerCase()) return json({ accepted: false });
      const result = await rpc<Case>("supplement_support_application", { p_case_id: c.id, p_expected_revision: c.revision, p_date: input.date });
      return json({ accepted: true, id: result.id });
    }
    if (input.op === "run") {
      const candidates = await rpc<{ source: string; source_id: string }[]>("support_automation_candidates", { p_since: cfg.since, p_limit: 8 });
      let processed = 0, deferred = 0;
      const deferredReasons: Record<string, number> = {};
      const deadline = Date.now() + 40000;
      for (const candidate of candidates) {
        if (Date.now() >= deadline) break;
        try { await process(candidate.source, candidate.source_id); processed++; }
        catch (error) {
          deferred++;
          const message = error instanceof Error ? error.message : '';
          const code = [...CONFLICTS, ...NEEDS_INFO, 'account_unavailable'].includes(message) || /^db_\d{3}_[A-Z0-9_]+$/i.test(message) ? message : 'processing_unavailable';
          deferredReasons[code] = (deferredReasons[code] ?? 0) + 1;
          console.warn('support-case-deferred', code);
        }
      }
      return json({ processed, deferred, deferredReasons });
    }
    if (input.op === "ack") {
      if (!UUID.test(String(input.id)) || !UUID.test(String(input.claim)) || (input.externalId !== null &&
          (typeof input.externalId !== "string" || !/^[\w:.-]{1,512}$/.test(input.externalId)))) return json({ error: "Invalid acknowledgement" }, 400);
      await rpc("finish_support_case_delivery", { p_delivery_id: input.id, p_claim_id: input.claim, p_external_id: input.externalId });
      return json({ acknowledged: true });
    }
    if (input.op === "defer") {
      if (!UUID.test(String(input.id)) || !UUID.test(String(input.claim)) || !Number.isInteger(input.delay) ||
          Number(input.delay) < 60 || Number(input.delay) > 86400) return json({ error: "Invalid delay" }, 400);
      await rpc("defer_support_case_delivery", { p_delivery_id: input.id, p_claim_id: input.claim, p_delay: input.delay });
      return json({ deferred: true });
    }
    let emailBudget = typeof input.emailBudget === "number" && Number.isInteger(input.emailBudget) ? Math.min(10, Math.max(0, input.emailBudget)) : 0;
    const pending = await db<Delivery[]>(`support_case_deliveries?select=*&status=in.(pending,sending)&available_at=lte.${new Date().toISOString()}&order=created_at.asc&limit=40${emailBudget ? "" : "&channel=neq.email"}`);
    const jobs = [];
    for (const delivery of pending) {
      if (jobs.length >= 10) break;
      if (delivery.channel === "app") { await rpc("deliver_support_app_notification", { p_delivery_id: delivery.id }); continue; }
      if (delivery.channel === "email" && emailBudget <= 0) continue;
      const claim = crypto.randomUUID();
      const claimed = await rpc<Delivery | null>("claim_support_case_delivery", { p_delivery_id: delivery.id, p_claim_id: claim });
      if (!claimed?.id) continue;
      const c = (await db<Case[]>(`support_cases?select=*&id=eq.${delivery.case_id}`))[0];
      if (!c) throw new Error("case_unavailable");
      let to: string | null = null;
      if (delivery.channel === "email") {
        emailBudget--;
        to = await verifiedEmail(c);
        if (!to) { await rpc("finish_support_case_delivery", { p_delivery_id: delivery.id, p_claim_id: claim, p_external_id: "no_reply_target" }); continue; }
      }
      let body = resultMessage(c.source, c.status, c.reason_code);
      if (c.source === "application" && c.status === "needs_information") {
        const rows = await db<Row[]>(`shop_owner_applications?select=message&id=eq.${c.source_id}`);
        if (openingDate(rows[0]?.message)) body = "개업일자 자료를 접수했습니다. 매장 관리 권한 또는 매장·좌표·증빙 정보의 추가 확인이 필요해 보완 확인 상태로 유지하고 있습니다. 이미 제출한 자료를 반복해서 보내실 필요는 없습니다. 추가 공식 확인 자료가 있다면 이 메일로 알려주세요.";
      }
      jobs.push({ id: delivery.id, claim, channel: delivery.channel, to, caseId: c.id, source: c.source,
        sourceId: c.source_id, status: c.status, reason: c.reason_code,
        subject: "[가챠맵] 접수 처리 안내", body });
    }
    return json({ jobs });
  } catch {
    return json({ error: "Processing unavailable" }, 503);
  }
}
