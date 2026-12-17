import { handleSupportIntake } from "./handler.ts";

// Deployment replaces the empty digest with SHA-256 of the dedicated feed token.
// Only the digest is deployed. The bearer token stays in Apps Script properties.
const TOKEN_DIGEST = "";

function serviceKey() {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (typeof keys.default === "string" && keys.default.startsWith("sb_secret_")) return keys.default;
  } catch { /* legacy projects use the server JWT */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

Deno.serve((request: Request) => handleSupportIntake(request, {
  tokenDigest: TOKEN_DIGEST,
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
  serviceRoleKey: serviceKey(),
}));
