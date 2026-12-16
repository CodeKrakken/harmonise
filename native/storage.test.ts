import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LiveEvent } from "../shared.types";

const storage = vi.hoisted(() => ({
  values: new Map<string, string>(),
  getItem: vi.fn(),
  setItem: vi.fn(),
}));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: storage.getItem, setItem: storage.setItem },
}));

const event: LiveEvent = {
  id: "event-1",
  promoterId: "promoter-1",
  title: "North Star Sessions",
  description: "An independent live music night.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: [{
    id: "slot-1",
    title: "Opening act",
    genre: "Soul",
    startTime: "19:30",
    durationMinutes: 45,
    financialTerms: { type: "fixed_fee", amountPence: 5000 },
    status: "available",
  }],
};

beforeEach(() => {
  storage.values.clear();
  storage.getItem.mockReset().mockImplementation(async (key: string) => storage.values.get(key) ?? null);
  storage.setItem.mockReset().mockImplementation(async (key: string, value: string) => {
    storage.values.set(key, value);
  });
});

describe("native local stores", () => {
  it("persists existing store data across module and store reloads", async () => {
    const first = await import("./storage");
    await first.createLocalStoreAccess("user-1", () => true)(({ events }) => events.save(event));

    vi.resetModules();
    const reloaded = await import("./storage");
    await expect(reloaded.createLocalStoreAccess("user-1", () => true)(
      ({ events }) => events.getById(event.id),
    )).resolves.toEqual(event);
    expect(storage.setItem).toHaveBeenCalledOnce();
  });

  it("serializes concurrent store operations without losing writes", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    const withLocalStores = createLocalStoreAccess("user-1", () => true);
    await Promise.all([
      withLocalStores(({ events }) => events.save(event)),
      withLocalStores(({ events }) => events.save({ ...event, id: "event-2" })),
    ]);
    const saved = await withLocalStores(({ events }) => events.getAll());
    expect(saved.map((item) => item.id)).toEqual(["event-1", "event-2"]);
  });

  it("surfaces read and write failures and allows a later retry", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    const withLocalStores = createLocalStoreAccess("user-1", () => true);
    storage.getItem.mockRejectedValueOnce(new Error("Read failed."));
    await expect(withLocalStores(({ events }) => events.getAll())).rejects.toThrow("Read failed.");
    storage.setItem.mockRejectedValueOnce(new Error("Write failed."));
    await expect(withLocalStores(({ events }) => events.save(event))).rejects.toThrow("Write failed.");
    await expect(withLocalStores(({ events }) => events.getAll())).resolves.toEqual([]);
    await withLocalStores(({ events }) => events.save(event));
    await expect(withLocalStores(({ events }) => events.getById(event.id))).resolves.toEqual(event);
  });

  it("rejects malformed or unexpected data rather than treating it as empty", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    const withLocalStores = createLocalStoreAccess("user-1", () => true);
    for (const value of ["{", "[]", '{"live-music-accounts":"secret"}']) {
      storage.getItem.mockResolvedValueOnce(value);
      await expect(withLocalStores(({ events }) => events.getAll()))
        .rejects.toThrow("Stored native application data is invalid.");
    }
  });

  it("does not commit when business logic fails and prevents using escaped stores", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    const withLocalStores = createLocalStoreAccess("user-1", () => true);
    await expect(withLocalStores(({ events }) => {
      events.save(event);
      throw new Error("Operation failed.");
    })).rejects.toThrow("Operation failed.");
    expect(storage.setItem).not.toHaveBeenCalled();
    const escaped = await withLocalStores(({ events }) => events);
    expect(() => escaped.getAll()).toThrow("Local stores may only be used during their operation.");

    await expect(withLocalStores(async () => undefined))
      .rejects.toThrow("Local store operations must be synchronous.");
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it("isolates accounts and restores the original account's data when switching back", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    let firstActive = true;
    let secondActive = false;
    const first = createLocalStoreAccess("user-1", () => firstActive);
    const second = createLocalStoreAccess("user-2", () => secondActive);
    await first(({ events }) => events.save(event));

    firstActive = false;
    secondActive = true;
    await expect(first(({ events }) => events.getAll())).rejects.toThrow("Your session changed.");
    await expect(second(({ events }) => events.getAll())).resolves.toEqual([]);
    await second(({ events }) => events.save({ ...event, id: "event-2" }));

    secondActive = false;
    const signedInAgain = createLocalStoreAccess("user-1", () => true);
    await expect(signedInAgain(({ events }) => events.getAll())).resolves.toEqual([event]);
    await expect(first(({ events }) => events.getAll())).rejects.toThrow("Your session changed.");
    await expect(second(({ events }) => events.getAll())).rejects.toThrow("Your session changed.");
  });

  it("rejects access after sign-out, including an in-flight read", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    let active = true;
    const withLocalStores = createLocalStoreAccess("user-1", () => active);
    await withLocalStores(({ events }) => events.save(event));
    let finishRead: (value: string | null) => void = () => {};
    let started: () => void = () => {};
    const readStarted = new Promise<void>((resolve) => { started = resolve; });
    storage.getItem.mockImplementationOnce(() => {
      started();
      return new Promise<string | null>((resolve) => { finishRead = resolve; });
    });
    const operation = vi.fn(({ events }: { events: import("./storage").LocalStores["events"] }) => events.getAll());
    const reading = withLocalStores(operation);
    await readStarted;
    active = false;
    finishRead(JSON.stringify({ "live-music-events": JSON.stringify([event]) }));
    await expect(reading).rejects.toThrow("Your session changed.");
    await expect(withLocalStores(({ events }) => events.getAll())).rejects.toThrow("Your session changed.");
    expect(operation).not.toHaveBeenCalled();
  });

  it("does not read or overwrite the legacy unscoped snapshot", async () => {
    const { createLocalStoreAccess } = await import("./storage");
    storage.values.set("harmonise-native-local-data", "legacy data");
    const withLocalStores = createLocalStoreAccess("user-1", () => true);
    await expect(withLocalStores(({ events }) => events.getAll())).resolves.toEqual([]);
    await withLocalStores(({ events }) => events.save(event));
    expect(storage.values.get("harmonise-native-local-data")).toBe("legacy data");
  });
});
