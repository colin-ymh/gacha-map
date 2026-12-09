import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import PageShell from "@/components/templates/common/page-shell";
import ShopApplicationPageContent from "./shop-application-page-content";

interface Props {
  searchParams: Promise<{ shopId?: string | string[] }>;
}

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const t = await getTranslations("shopApplication");
  const { shopId } = await searchParams;
  return { title: t(shopId === undefined ? "titleNew" : "titleClaim") };
}

export default async function ShopApplicationPage({ searchParams }: Props) {
  const { shopId } = await searchParams;
  return (
    <PageShell>
      <ShopApplicationPageContent shopId={Array.isArray(shopId) ? "" : shopId} />
    </PageShell>
  );
}
