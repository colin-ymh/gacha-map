interface CheckConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  secretKeys?: string[];
  ntsServiceKey: string;
}

const DEV_ORIGIN = "https://epcsyfirxeqzjfnltcai.supabase.co";
const TEST_NUMBER = "0000000000";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** Fixed fictitious inputs only. This diagnostic never reads or modifies the database. */
export async function handleNtsCheck(request: Request, config: CheckConfig) {
  // Dashboard test requests may supply their own gateway JWT. A separate server
  // credential header retains the same privilege check without relying on that header.
  const serverCredential = request.headers.get("x-support-admin-key");
  const apiKey = request.headers.get("apikey");
  const keys = [config.serviceRoleKey, ...(config.secretKeys ?? [])].filter(Boolean);
  if (!keys.some(key => request.headers.get("authorization") === `Bearer ${key}` || serverCredential === key || apiKey === key)) {
    return json({ error: "Unauthorized" }, 401);
  }
  if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
  if (config.supabaseUrl !== DEV_ORIGIN) return json({ error: "Development project required" }, 403);
  if (!config.ntsServiceKey.trim()) return json({ error: "NTS key not configured" }, 503);
  try {
    const body = await request.text();
    if (body.trim() && (body.trim() !== "{}")) return json({ error: "No input accepted" }, 400);
  } catch {
    return json({ error: "Invalid request" }, 400);
  }

  async function check(path: "status" | "validate") {
    const url = new URL(`https://api.odcloud.kr/api/nts-businessman/v1/${path}`);
    // Secret is stored decoded. URLSearchParams performs the single required encoding.
    url.searchParams.set("serviceKey", config.ntsServiceKey.trim());
    url.searchParams.set("returnType", "JSON");
    const payload = path === "status" ? { b_no: [TEST_NUMBER] } : {
      businesses: [{ b_no: TEST_NUMBER, start_dt: "20000101", p_nm: "QA TEST" }],
    };
    try {
      const response = await fetch(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) return { connected: false, httpStatus: response.status, expectedTestResult: false };
      const data = await response.json();
      const row = Array.isArray(data.data) && data.data.length === 1 ? data.data[0] : null;
      const expected = data.status_code === "OK" && row?.b_no === TEST_NUMBER &&
        (path === "status" ? row.b_stt_cd === "" : row.valid === "02");
      return { connected: !!expected, httpStatus: response.status, expectedTestResult: !!expected };
    } catch {
      // Never expose upstream exceptions: their request URLs may contain the service key.
      return { connected: false, httpStatus: null, expectedTestResult: false };
    }
  }

  const [status, validate] = await Promise.all([check("status"), check("validate")]);
  const connected = status.connected && validate.connected;
  return json({ connected, checks: { status, validate }, testDataOnly: true }, connected ? 200 : 502);
}
