"use client";

import styled from "styled-components";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import Input from "@/components/atoms/common/input";
import Button from "@/components/atoms/common/button";
import type { ShopApplicationCandidate } from "@gacha-map/shared/src/hooks/useShopApplicationCandidates";

const Panel = styled.section`
  display: grid;
  gap: 16px;
  padding: 16px;
  color: ${({ theme }) => theme.colors.gray900};

  @media (max-width: 767px) {
    input {
      font-size: ${({ theme }) => theme.fontSize.base};
    }
  }
`;
const ShopButton = styled.button`
  display: grid;
  gap: 4px;
  padding: 12px;
  text-align: start;
  border: 1px solid ${({ theme }) => theme.colors.border};
  border-radius: ${({ theme }) => theme.borderRadius.lg};
  background: ${({ theme }) => theme.colors.primaryBg};
  color: ${({ theme }) => theme.colors.gray900};
  cursor: pointer;
`;

interface Props {
  reason: "loadingLink" | "invalidLink" | "unavailableShop" | "ownedShop" | "loadFailed";
  onRetry?: () => void;
  search?: {
    query: string;
    onChange: (value: string) => void;
    candidates: { items: ShopApplicationCandidate[]; failed: boolean; loading: boolean; retry: () => void };
    onSelect: (id: string) => void;
  };
}

export default function ShopApplicationLinkView({ reason, onRetry, search }: Props) {
  const t = useTranslations("shopApplication");
  return <Panel>
    <h1>{t("titleClaim")}</h1>
    <p role="status">{t(reason)}</p>
    {onRetry && <Button onClick={onRetry}>{t("candidateRetry")}</Button>}
    {search && <>
      <label htmlFor="application-shop-search">{t("searchShop")}</label>
      <Input id="application-shop-search" value={search.query} onChange={(e) => search.onChange(e.target.value)} placeholder={t("shopNamePlaceholder")} />
      <p>{t("searchShopHint")}</p>
      {search.candidates.loading && <p role="status">{t("candidateLoading")}</p>}
      {search.candidates.failed && <>
        <p role="status">{t("candidateError")}</p>
        <Button onClick={search.candidates.retry}>{t("candidateRetry")}</Button>
      </>}
      {search.candidates.items.map((shop) => <ShopButton key={shop.id} onClick={() => search.onSelect(shop.id)}>
        <strong>{shop.name}</strong><span>{shop.address}</span><span>{t("submitClaim")}</span>
      </ShopButton>)}
      <Link href="/shop-application">{t("titleNew")}</Link>
    </>}
  </Panel>;
}
