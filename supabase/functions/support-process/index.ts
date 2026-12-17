import { handleSupportProcess } from "./handler.ts";

// Deployment substitutes environment-specific public configuration; raw tokens remain in Apps Script.
const TOKEN_DIGEST = "";
const EXPECTED_ORIGIN = "";
const PROCESS_FROM = "";

function serviceKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (typeof keys.default === "string" && keys.default.startsWith("sb_secret_")) return keys.default;
  } catch { /* legacy projects use the server JWT */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

Deno.serve((request: Request) => handleSupportProcess(request, {
  tokenDigest: TOKEN_DIGEST, expectedOrigin: EXPECTED_ORIGIN, since: PROCESS_FROM,
  origin: Deno.env.get("SUPABASE_URL") ?? "", serviceKey: serviceKey(), ntsKey: Deno.env.get("NTS_SERVICE_KEY") ?? "",
}));
