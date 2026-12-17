export type BusinessCheck = { state: "active" | "closed" | "unknown" | "suspended" | "unavailable"; valid: boolean | null; addressMatched: boolean | null };

export async function checkBusiness(key: string, number: string, name: string, date: string | null, address: string | null): Promise<BusinessCheck> {
  if (!key) return { state: "unavailable", valid: null, addressMatched: null };
  const digits = number.replace(/\D/g, "");
  if (!/^\d{10}$/.test(digits)) return { state: "unknown", valid: null, addressMatched: null };
  async function call(path: string, body: unknown) {
    const url = new URL(`https://api.odcloud.kr/api/nts-businessman/v1/${path}`);
    url.searchParams.set("serviceKey", key);
    url.searchParams.set("returnType", "JSON");
    const response = await fetch(url, { method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error("nts_unavailable");
    const result = await response.json();
    if (result.status_code !== "OK" || !Array.isArray(result.data) || result.data.length !== 1 || result.data[0].b_no !== digits) throw new Error("nts_unavailable");
    return result.data[0];
  }
  try {
    const status = await call("status", { b_no: [digits] });
    const states: Record<string, BusinessCheck["state"]> = { "01": "active", "02": "suspended", "03": "closed", "": "unknown" };
    const state = states[status.b_stt_cd];
    if (!state) throw new Error("nts_unavailable");
    if (state !== "active" || !date) return { state, valid: null, addressMatched: null };
    const identity = { b_no: digits, start_dt: date, p_nm: name };
    const row = await call("validate", { businesses: [identity] });
    if (row.valid !== "01" && row.valid !== "02") throw new Error("nts_unavailable");
    if (row.valid === "02" || !address) return { state, valid: row.valid === "01", addressMatched: null };
    const located = await call("validate", { businesses: [{ ...identity, b_adr: address }] });
    if (located.valid !== "01" && located.valid !== "02") throw new Error("nts_unavailable");
    return { state, valid: true, addressMatched: located.valid === "01" };
  } catch {
    return { state: "unavailable", valid: null, addressMatched: null };
  }
}
