import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

const SOURCES = {
  report: { table: "reports", columns: "id,created_at,report_type" },
  application: { table: "shop_owner_applications", columns: "id,created_at,type" },
} as const;
const PAGE_SIZE = 50;
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function respond(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function GET(request: Request) {
  const secret = process.env.SUPPORT_INTAKE_SECRET;
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret ?? ""}`);
  if (
    !secret ||
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  ) {
    return respond({ error: "Unauthorized" }, 401);
  }

  const params = new URL(request.url).searchParams;
  const source = params.get("source");
  const since = params.get("since") ?? "";
  const afterId = params.get("afterId");
  if (
    (source !== "report" && source !== "application") ||
    !TIMESTAMP.test(since) || !Number.isFinite(Date.parse(since)) ||
    (afterId !== null && !UUID.test(afterId))
  ) {
    return respond({ error: "Invalid source or cursor" }, 400);
  }

  const { table, columns } = SOURCES[source];
  const query = createAdminClient()
    .from(table)
    .select(columns)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(PAGE_SIZE);
  const { data, error } = await (afterId
    ? query.or(`created_at.gt.${since},and(created_at.eq.${since},id.gt.${afterId})`)
    : query.gte("created_at", since));
  if (error) {
    console.error("[support-intake] source query failed", source, error.code);
    return respond({ error: "Source unavailable" }, 503);
  }

  return respond({
    events: (data ?? []).map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      kind: "report_type" in row ? row.report_type : row.type,
    })),
  });
}
