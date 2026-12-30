import { afterEach, describe, expect, it, vi } from "vitest";
import { checkManualLocation, locationService } from "./locationService";

afterEach(() => { vi.unstubAllGlobals(); });

describe("location Worker client", () => {
  it("uses the hosted Worker for Belfast city and postcode searches", async () => {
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

  it("surfaces failures and rejects malformed suggestions", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ results: [{ city: "Belfast" }] }) });
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(locationService.venues("venue", signal)).rejects.toThrow("unavailable");
    await expect(locationService.venues("venue", signal)).rejects.toThrow("invalid response");
  });

  it("checks manual postcodes and reports uncertain city matches without treating them as invalid", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({
      results: [{ postcode: "BT1 5GS", currencyCode: "GBP", currencySymbol: "£" }],
    }) }).mockResolvedValueOnce({ ok: true, json: async () => ({
      results: [{ name: "Belfast", currencyCode: "GBP", currencySymbol: "£" }],
    }) }).mockResolvedValueOnce({ ok: true, json: async () => ({
      results: [{ postcode: "SW1A 1AA", currencyCode: "GBP", currencySymbol: "£" }],
    }) }).mockResolvedValueOnce({ ok: true, json: async () => ({
      results: [{ name: "City of Westminster", currencyCode: "GBP", currencySymbol: "£" }],
    }) });
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(checkManualLocation("belfast", "BT1 5GS", signal)).resolves.toEqual({
      match: "suggested", currencyCode: "GBP", currencySymbol: "£",
    });
    await expect(checkManualLocation("London", "SW1A 1AA", signal)).resolves.toEqual({
      match: "uncertain", currencyCode: "GBP", currencySymbol: "£",
    });
  });

  it("rejects incomplete, malformed and nonexistent postcodes and surfaces lookup failures", async () => {
    const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ results: [] }) })
      .mockResolvedValueOnce({ ok: false });
    vi.stubGlobal("fetch", fetcher);
    const signal = new AbortController().signal;
    await expect(checkManualLocation("", "BT1 5GS", signal)).rejects.toThrow("both a city and postcode");
    await expect(checkManualLocation("Belfast", "invalid", signal)).rejects.toThrow("full UK postcode");
    await expect(checkManualLocation("Belfast", "BT1 5GS", signal)).rejects.toThrow("not found");
    await expect(checkManualLocation("Belfast", "BT1 5GS", signal)).rejects.toThrow("unavailable");
  });
});
