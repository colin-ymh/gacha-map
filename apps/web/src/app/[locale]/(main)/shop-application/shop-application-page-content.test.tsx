import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ThemeProvider } from "styled-components";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { theme } from "@/styles/theme";
import ShopApplicationPageContent from "./shop-application-page-content";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), replace: vi.fn(), unsubscribe: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: {
  getUser: mocks.getUser,
  onAuthStateChange: () => ({ data: { subscription: { unsubscribe: mocks.unsubscribe } } }),
} }) }));
vi.mock("@/i18n/navigation", () => ({ useRouter: () => ({ replace: mocks.replace, push: vi.fn() }), Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a> }));
vi.mock("@/components/organisms/auth/login-popup", () => ({ default: ({ returnUrl }: { returnUrl: string }) => <p>login:{returnUrl}</p> }));
vi.mock("@/components/organisms/shop-application/shop-application-form", () => ({ default: ({ shopName, shopAddress }: { shopName?: string; shopAddress?: string }) => <p>form:{shopName}:{shopAddress}</p> }));
const id = "11111111-1111-4111-8111-111111111111";
function view(shopId?: string) { return <ThemeProvider theme={theme}><ShopApplicationPageContent shopId={shopId} /></ThemeProvider>; }
beforeEach(() => { mocks.getUser.mockResolvedValue({ data: { user: { id: "user" } } }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("keeps the form closed until the linked shop is loaded and confirmed", async () => {
  let resolve!: (value: unknown) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise((done) => { resolve = done; })));
  render(view(id));
  expect(await screen.findByText("loadingLink")).toBeVisible();
  expect(screen.queryByText(/form:/)).not.toBeInTheDocument();
  resolve({ ok: true, json: async () => ({ shop: { id, name: "홍대점", address: "마포구", owner_id: null } }) });
  expect(await screen.findByText("form:홍대점:마포구")).toBeVisible();
});

it.each([["", "invalidLink"], ["invalid", "invalidLink"], [id, "unavailableShop"]])("rejects invalid/unavailable shop %s and offers search", async (shopId, reason) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
  render(view(shopId));
  expect(await screen.findByText(reason)).toBeVisible();
  expect(screen.getByLabelText("searchShop")).toBeVisible();
  expect(screen.queryByText(/form:/)).not.toBeInTheDocument();
});

it("blocks an already owned shop", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ shop: { id, name: "홍대점", owner_id: "owner" } }) }));
  render(view(id));
  expect(await screen.findByText("ownedShop")).toBeVisible();
});

it("searches and routes to a confirmed candidate without writing", async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ candidates: [{ id, name: "홍대점", address: "마포구", claimable: true }] }) });
  vi.stubGlobal("fetch", fetchMock);
  render(view("invalid"));
  fireEvent.change(await screen.findByLabelText("searchShop"), { target: { value: "홍대" } });
  fireEvent.click(await screen.findByRole("button", { name: /홍대점/ }));
  expect(mocks.replace).toHaveBeenCalledWith(`/shop-application?shopId=${id}`);
  expect(fetchMock.mock.calls.every(([, options]) => options?.method !== "POST")).toBe(true);
});

it("does not reuse a previously loaded shop when the link changes", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ shop: { id, name: "홍대점", owner_id: null } }) }));
  const { rerender } = render(view(id));
  await screen.findByText("form:홍대점:");
  rerender(view("invalid"));
  await screen.findByText("invalidLink");
  expect(screen.queryByText(/form:/)).not.toBeInTheDocument();
});

it("preserves the complete claim URL when login is required", async () => {
  window.history.replaceState({}, "", `/ko/shop-application?shopId=${id}`);
  mocks.getUser.mockResolvedValue({ data: { user: null } });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
  render(view(id));
  expect(await screen.findByText(`login:${window.location.href}`)).toBeVisible();
});

it("starts the public new-shop link without a shop lookup", async () => {
  const fetchMock = vi.fn(); vi.stubGlobal("fetch", fetchMock);
  render(view());
  await waitFor(() => expect(screen.getByText("form::")).toBeVisible());
  expect(fetchMock).not.toHaveBeenCalled();
});

it("allows uppercase UUID links returned canonically by the API", async () => {
  const canonical = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ shop: { id: canonical, name: "대문자 링크", owner_id: null } }) }));
  render(view(canonical.toUpperCase()));
  expect(await screen.findByText("form:대문자 링크:")).toBeVisible();
});

it("offers retry for transient lookup failure and opens the form after recovery", async () => {
  vi.stubGlobal("fetch", vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce({ ok: true, json: async () => ({ shop: { id, name: "재시도 매장", owner_id: null } }) }));
  render(view(id));
  expect(await screen.findByText("loadFailed")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "candidateRetry" }));
  expect(await screen.findByText("form:재시도 매장:")).toBeVisible();
});
