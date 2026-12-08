import { afterEach, describe, expect, it, vi } from "vitest";
import { createTicketOrderStore } from "../backend/components/ticketOrderStore/ticketOrderStore";
import type { LiveEvent, LocalAccount } from "../shared.types";

const uuid = "12345678-1234-4234-8234-123456789abc";
vi.mock("expo-crypto", () => ({ randomUUID: () => "12345678-1234-4234-8234-123456789abc" }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("native UUID setup", () => {
  it("installs Expo's UUID function when crypto is missing and shared stores use it", async () => {
    vi.stubGlobal("crypto", undefined);
    await import("./crypto");
    expect(globalThis.crypto.randomUUID()).toBe(uuid);
    const values = new Map<string, string>();
    const store = createTicketOrderStore({
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => { values.set(key, value); },
    });
    const promoter: LocalAccount = {
      id: "promoter", username: "Promoter", email: "promoter@example.com", accountType: "promoter",
    };
    const event: LiveEvent = {
      id: "event", promoterId: promoter.id, title: "Show", description: "Live music",
      startsAt: "2100-01-01T00:00:00.000Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "open", slots: [],
    };
    expect(store.createType({ event, promoter, name: "Entry", pricePence: 0, quantity: 10 }).id).toBe(uuid);
  });

  it("adds randomUUID to an existing crypto object without replacing its other methods", async () => {
    const getRandomValues = vi.fn();
    vi.stubGlobal("crypto", { getRandomValues });
    await import("./crypto");
    expect(globalThis.crypto.getRandomValues).toBe(getRandomValues);
    expect(globalThis.crypto.randomUUID()).toBe(uuid);
  });

  it("preserves an existing native randomUUID", async () => {
    const existing = vi.fn(() => "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    vi.stubGlobal("crypto", { randomUUID: existing });
    await import("./crypto");
    expect(globalThis.crypto.randomUUID()).toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(existing).toHaveBeenCalledOnce();
  });
});
