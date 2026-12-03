import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ id: string }>;
}

/** SNS announcements have their own source and never masquerade as owner stock. */
export async function GET(request: NextRequest, { params }: Props) {
  const { id } = await params;
  const rawLimit = request.nextUrl.searchParams.get("limit");
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id)
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    return NextResponse.json({ error: "Invalid shop ID or limit" }, { status: 400 });
  }
  try {
    const client = createAdminClient();
    const { data: shop, error: shopError } = await client.from("shops")
      .select("id").eq("id", id).eq("status", "active").maybeSingle();
    if (shopError) return NextResponse.json({ error: "Could not load shop" }, { status: 503 });
    if (!shop) return NextResponse.json({ error: "Shop not found" }, { status: 404 });
    const { data, error } = await client.rpc("get_shop_instagram_offers", { p_shop_id: id, p_limit: limit });
    if (error) return NextResponse.json({ error: "Instagram announcements are temporarily unavailable" }, { status: 503 });
    return NextResponse.json({
      shop_id: id,
      source: "instagram_announcement",
      is_realtime_stock: false,
      max_age_days: 14,
      offers: data ?? [],
    }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Instagram announcements are temporarily unavailable" }, { status: 503 });
  }
}
