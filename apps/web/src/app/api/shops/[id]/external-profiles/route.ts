import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
interface Props { params: Promise<{ id: string }> }

export async function GET(_request: NextRequest, { params }: Props) {
  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(id)) {
    return NextResponse.json({ error: "Invalid shop ID" }, { status: 400 });
  }
  try {
    const client = createAdminClient();
    const { data: shop, error: shopError } = await client.from("shops")
      .select("id").eq("id", id).eq("status", "active").maybeSingle();
    if (shopError) return NextResponse.json({ error: "Shop profiles are temporarily unavailable" }, { status: 503 });
    if (!shop) return NextResponse.json({ error: "Shop not found" }, { status: 404 });
    const { data, error } = await client.rpc("get_shop_external_profiles", { p_shop_id: id });
    if (error || !Array.isArray(data) || data.length > 2) {
      return NextResponse.json({ error: "Shop profiles are temporarily unavailable" }, { status: 503 });
    }
    // Explicit projection prevents future proof/review columns from becoming public.
    const profiles = data.map((row: Record<string, unknown>) => ({
      provider: row.provider, profile_url: row.profile_url, username: row.username,
      display_name: row.display_name, biography: row.biography, address: row.address,
      category: row.category, image_url: row.image_url, website_url: row.website_url,
      last_verified_at: row.last_verified_at, is_shared: row.is_shared,
    }));
    return NextResponse.json({ shop_id: id, profiles }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Shop profiles are temporarily unavailable" }, { status: 503 });
  }
}
