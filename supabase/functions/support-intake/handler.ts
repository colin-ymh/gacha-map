const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

export interface FeedConfig {
  tokenDigest: string;
  supabaseUrl: string;
  serviceRoleKey: string;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function handleSupportIntake(request: Request, config: FeedConfig) {
  const auth = request.headers.get("authorization") ?? "";
  if (!/^[a-f0-9]{64}$/.test(config.tokenDigest) || !/^Bearer [a-f0-9]{64}$/.test(auth)) {
    return json({ error: "Unauthorized" }, 401);
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(auth.slice(7)));
  const hex = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  let mismatch = 0;
  for (let i = 0; i < 64; i++) mismatch |= hex.charCodeAt(i) ^ config.tokenDigest.charCodeAt(i);
  if (mismatch) return json({ error: "Unauthorized" }, 401);
  if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);

  const params = new URL(request.url).searchParams;
  const source = params.get("source");
  const since = params.get("since") ?? "";
  const afterId = params.get("afterId");
  if ((source !== "report" && source !== "application") || !TIME.test(since) ||
      !Number.isFinite(Date.parse(since)) || (afterId !== null && !UUID.test(afterId))) {
    return json({ error: "Invalid source or cursor" }, 400);
  }
  if (!config.supabaseUrl || !config.serviceRoleKey) return json({ error: "Source unavailable" }, 503);

  const table = source === "report" ? "reports" : "shop_owner_applications";
  const kind = source === "report" ? "report_type" : "type";
  const url = new URL(`/rest/v1/${table}`, config.supabaseUrl);
  url.searchParams.set("select", `id,created_at,${kind}`);
  url.searchParams.set("order", "created_at.asc,id.asc");
  url.searchParams.set("limit", "50");
  if (afterId) {
    url.searchParams.set("or", `(created_at.gt.${since},and(created_at.eq.${since},id.gt.${afterId}))`);
  } else {
    url.searchParams.set("created_at", `gte.${since}`);
  }
  try {
    const response = await fetch(url, {
      headers: { apikey: config.serviceRoleKey, Authorization: `Bearer ${config.serviceRoleKey}` },
      signal: AbortSignal.timeout(10000),
      redirect: "error",
    });
    if (!response.ok) return json({ error: "Source unavailable" }, 503);
    const rows = await response.json();
    return json({ events: rows.map((row: Record<string, string>) => ({
      id: row.id, createdAt: row.created_at, kind: row[kind],
    })) });
  } catch {
    return json({ error: "Source unavailable" }, 503);
  }
}
