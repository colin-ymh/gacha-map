import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useShopApplicationCandidates } from "@gacha-map/shared/src/hooks/useShopApplicationCandidates";

afterEach(() => { cleanup(); vi.useRealTimers(); });

it("shows loading immediately and starts the web lookup after 150ms", async () => {
  vi.useFakeTimers();
  const lookup = vi.fn().mockResolvedValue([{ id: "shop", name: "홍대점", address: null, claimable: true }]);
  const { result } = renderHook(() => useShopApplicationCandidates("홍대", true, lookup, 150));
  expect(result.current.loading).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(149));
  expect(lookup).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(lookup).toHaveBeenCalledTimes(1);
  expect(result.current.loading).toBe(false);
  expect(result.current.items[0].name).toBe("홍대점");
});

it("preserves the default mobile delay and does not search short or composing input", async () => {
  vi.useFakeTimers();
  const lookup = vi.fn().mockResolvedValue([]);
  const { result, rerender } = renderHook(({ name, enabled }) => useShopApplicationCandidates(name, enabled, lookup), { initialProps: { name: "홍", enabled: true } });
  expect(result.current.loading).toBe(false);
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(lookup).not.toHaveBeenCalled();
  rerender({ name: "홍대", enabled: false });
  await act(() => vi.advanceTimersByTimeAsync(400));
  expect(lookup).not.toHaveBeenCalled();
  rerender({ name: "홍대", enabled: true });
  await act(() => vi.advanceTimersByTimeAsync(299));
  expect(lookup).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(lookup).toHaveBeenCalledTimes(1);
});

it("aborts a previous lookup and ignores its late response", async () => {
  vi.useFakeTimers();
  let resolveFirst!: (value: unknown[]) => void;
  const lookup = vi.fn().mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; })).mockResolvedValueOnce([]);
  const { result, rerender } = renderHook(({ name }) => useShopApplicationCandidates(name, true, lookup, 150), { initialProps: { name: "홍대" } });
  await act(() => vi.advanceTimersByTimeAsync(150));
  const signal = lookup.mock.calls[0][1] as AbortSignal;
  rerender({ name: "강남" });
  expect(signal.aborted).toBe(true);
  await act(async () => resolveFirst([{ id: "old", name: "홍대점", claimable: true }]));
  expect(result.current.items).toEqual([]);
  expect(result.current.loading).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(150));
  expect(result.current.loading).toBe(false);
  expect(result.current.items).toEqual([]);
});
