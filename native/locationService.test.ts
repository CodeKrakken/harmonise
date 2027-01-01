import { afterEach, describe, expect, it, vi } from "vitest";
import { checkManualLocation, locationService } from "./locationService";

afterEach(() => { vi.unstubAllGlobals(); });

describe("location Worker client", () => {
  it("uses the hosted Worker for linked city and postcode searches", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      results: [{ name: "Belfast", currencyCode: "GBP", currencySymbol: "£" }],
    }) });
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(locationService.citiesForPostcode("BT1 5GS", signal)).resolves.toMatchObject([{ name: "Belfast" }]);
    expect(fetcher).toHaveBeenCalledWith(
      "https://harmonise-location.donaldnewholmiii.workers.dev/cities?postcode=BT1%205GS", { signal },
    );
  });

  it("surfaces lookup failures and rejects malformed suggestions", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false, json: async () => ({ error: "offline" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [{ city: "Belfast" }] }) });
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(locationService.venues("venue", signal)).rejects.toThrow("unavailable");
    await expect(locationService.venues("venue", signal)).rejects.toThrow("invalid response");
  });

  it("validates the complete manual city and postcode pair through the API", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      valid: true, city: "Belfast", postcode: "BT1 5GS", currencyCode: "GBP", currencySymbol: "£",
    }) });
    vi.stubGlobal("fetch", fetcher);
    await expect(checkManualLocation(" belfast ", "BT1 5GS", new AbortController().signal)).resolves.toEqual({
      city: "Belfast", postcode: "BT1 5GS", currencyCode: "GBP", currencySymbol: "£",
    });
    expect(fetcher).toHaveBeenCalledWith(
      "https://harmonise-location.donaldnewholmiii.workers.dev/validate-location?city=belfast&postcode=BT1%205GS",
      { signal: expect.any(AbortSignal) },
    );
  });

  it("rejects API-reported city/postcode mismatches and invalid API responses", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({
      ok: false, json: async () => ({ error: "The city and postcode do not match" }),
    }).mockResolvedValueOnce({ ok: true, json: async () => ({ valid: true, city: "Belfast" }) });
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(checkManualLocation("Belfast", "SW1A 1AA", signal)).rejects.toThrow("do not match");
    await expect(checkManualLocation("Belfast", "BT1 5GS", signal)).rejects.toThrow("invalid response");
  });
});
