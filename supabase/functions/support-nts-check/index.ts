import { handleNtsCheck } from "./handler.ts";

// Support both Supabase's current named secret keys and the legacy server JWT.
function secretKeys(): string[] {
  try {
    const value = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    return Object.values(value).filter((key): key is string => typeof key === "string" && key.startsWith("sb_secret_"));
  } catch {
    return [];
  }
}

Deno.serve((request: Request) => handleNtsCheck(request, {
  supabaseUrl: Deno.env.get("SUPABASE_URL") ?? "",
  serviceRoleKey: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  secretKeys: secretKeys(),
  ntsServiceKey: Deno.env.get("NTS_SERVICE_KEY") ?? "",
}));
