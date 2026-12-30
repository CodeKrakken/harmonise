import { afterEach, describe, expect, it, vi } from "vitest";
import { locationService } from "./locationService";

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
});
