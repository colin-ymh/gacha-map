"use client";

import { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import {
  useShopApplicationCandidates,
  type ShopApplicationCandidate,
} from "@gacha-map/shared/src/hooks/useShopApplicationCandidates";
import { useRouter } from "@/i18n/navigation";
import { createClient } from "@/lib/supabase/client";
import LoginPopup from "@/components/organisms/auth/login-popup";
import ShopApplicationForm from "@/components/organisms/shop-application/shop-application-form";
import ShopApplicationLinkView from "@/components/organisms/shop-application/shop-application-link.view";

type Target = {
  id: string;
  name: string;
  address: string | null;
  owner_id: string | null;
};
type LinkState =
  | { id?: string; status: "loading" }
  | { id?: string; status: "ready"; shop?: Target }
  | {
      id?: string;
      status: "invalidLink" | "unavailableShop" | "ownedShop" | "loadFailed";
    };

async function searchShops(query: string, signal: AbortSignal) {
  const response = await fetch(
    `/api/shop-applications/shop-candidates?q=${encodeURIComponent(query)}`,
    { signal },
  );
  if (!response.ok) throw new Error("Shop search failed");
  const data: { candidates: ShopApplicationCandidate[] } = await response.json();
  return data.candidates;
}

export default function ShopApplicationPageContent({
  shopId,
}: {
  shopId?: string;
}) {
  const router = useRouter();
  const t = useTranslations("shopApplication");
  const [auth, setAuth] = useState<"loading" | "guest" | "user" | "failed">(
    "loading",
  );
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState<LinkState>({ status: "loading" });
  const [query, setQuery] = useState("");
  const state: LinkState =
    target.id === shopId ? target : { id: shopId, status: "loading" };
  const candidates = useShopApplicationCandidates(
    query,
    auth === "user" && state.status !== "ready",
    searchShops,
    150,
  );

  useEffect(() => {
    let active = true;
    const supabase = createClient();
    supabase.auth
      .getUser()
      .then(({ data: { user }, error }) => {
        if (!active) return;
        setAuth(
          user
            ? "user"
            : error && error.name !== "AuthSessionMissingError"
              ? "failed"
              : "guest",
        );
      })
      .catch(() => {
        if (active) setAuth("failed");
      });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active) setAuth(session?.user ? "user" : "guest");
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [attempt]);

  useEffect(() => {
    const controller = new AbortController();
    const update = (value: LinkState) => {
      if (!controller.signal.aborted) setTarget(value);
    };
    if (shopId === undefined) {
      update({ status: "ready" });
    } else if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        shopId,
      )
    ) {
      update({ id: shopId, status: "invalidLink" });
    } else {
      update({ id: shopId, status: "loading" });
      fetch(`/api/shops/${encodeURIComponent(shopId)}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) {
            update({
              id: shopId,
              status: response.status === 404 ? "unavailableShop" : "loadFailed",
            });
            return;
          }
          const { shop } = await response.json();
          if (!shop || typeof shop.id !== "string" || shop.id.toLowerCase() !== shopId.toLowerCase() || !shop.name) {
            update({ id: shopId, status: "unavailableShop" });
          } else {
            update(
              shop.owner_id
                ? { id: shopId, status: "ownedShop" }
                : { id: shopId, status: "ready", shop },
            );
          }
        })
        .catch(() => update({ id: shopId, status: "loadFailed" }));
    }
    return () => controller.abort();
  }, [shopId, attempt]);

  const retry = () => {
    setAuth("loading");
    setAttempt((value) => value + 1);
  };
  if (auth === "loading")
    return <ShopApplicationLinkView reason="loadingLink" />;
  if (auth === "failed")
    return <ShopApplicationLinkView reason="loadFailed" onRetry={retry} />;
  if (auth === "guest") {
    return (
      <LoginPopup
        onClose={() => router.push("/")}
        returnUrl={window.location.href}
        title={t("loginRequired")}
      />
    );
  }
  if (state.status !== "ready") {
    return (
      <ShopApplicationLinkView
        reason={state.status === "loading" ? "loadingLink" : state.status}
        onRetry={state.status === "loadFailed" ? retry : undefined}
        search={
          state.status !== "loading"
            ? {
                query,
                onChange: setQuery,
                candidates,
                onSelect: (id) =>
                  router.replace(
                    `/shop-application?shopId=${encodeURIComponent(id)}`,
                  ),
              }
            : undefined
        }
      />
    );
  }
  return (
    <ShopApplicationForm
      key={shopId ?? "new"}
      shopId={shopId}
      shopName={state.shop?.name}
      shopAddress={state.shop?.address ?? undefined}
      onBack={() => router.push("/")}
    />
  );
}
