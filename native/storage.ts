import AsyncStorage from "@react-native-async-storage/async-storage";

import { createApplicationStore } from "../backend/components/applicationStore/applicationStore";
import { createEventStore } from "../backend/components/eventStore/eventStore";
import { createReviewStore } from "../backend/components/reviewStore/reviewStore";
import { createTicketOrderStore } from "../backend/components/ticketOrderStore/ticketOrderStore";
import { createVenueBookingStore } from "../backend/components/venueBookingStore/venueBookingStore";

const STORAGE_KEY_PREFIX = "harmonise-native-local-data:user:";
const keys = new Set([
  "live-music-events",
  "live-music-applications",
  "live-music-venue-availability",
  "live-music-venue-bookings",
  "live-music-reviews",
  "live-music-ticket-orders",
  "live-music-ticket-types",
]);

type LocalStores = {
  events: ReturnType<typeof createEventStore>;
  applications: ReturnType<typeof createApplicationStore>;
  venueBookings: ReturnType<typeof createVenueBookingStore>;
  reviews: ReturnType<typeof createReviewStore>;
  tickets: ReturnType<typeof createTicketOrderStore>;
};

let pending: Promise<void> = Promise.resolve();

function readSnapshot(value: string | null): Record<string, string> {
  if (value === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error("Stored native application data is invalid.", { cause: error });
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) ||
      Object.entries(parsed).some(([key, item]) => !keys.has(key) || typeof item !== "string")) {
    throw new Error("Stored native application data is invalid.");
  }
  return parsed as Record<string, string>;
}

/**
 * Run synchronous local-store work against one persisted snapshot. Await the
 * returned promise before using the result; never put credentials in these stores.
 */
type LocalStoreAccess = <T>(
  operation: (stores: LocalStores) => T & (T extends PromiseLike<unknown> ? never : unknown),
) => Promise<T>;

function createLocalStoreAccess(userId: string, isSessionActive: () => boolean): LocalStoreAccess {
  if (!userId.trim()) throw new Error("A signed-in user is required for local storage.");
  const storageKey = `${STORAGE_KEY_PREFIX}${encodeURIComponent(userId)}`;

  function checkSession(): void {
    if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
  }

  return function withLocalStores<T>(
    operation: (stores: LocalStores) => T & (T extends PromiseLike<unknown> ? never : unknown),
  ): Promise<T> {
    const task = pending.then(async () => {
      checkSession();
      const snapshot = readSnapshot(await AsyncStorage.getItem(storageKey));
      checkSession();
      let active = true;
      let changed = false;
      function checkKey(key: string): void {
        if (!active) throw new Error("Local stores may only be used during their operation.");
        checkSession();
        if (!keys.has(key)) throw new Error("Unsupported native storage key.");
      }
      const storage = {
        getItem(key: string): string | null {
          checkKey(key);
          return snapshot[key] ?? null;
        },
        setItem(key: string, value: string): void {
          checkKey(key);
          snapshot[key] = value;
          changed = true;
        },
      };
      const stores: LocalStores = {
        events: createEventStore(storage),
        applications: createApplicationStore(storage),
        venueBookings: createVenueBookingStore(storage),
        reviews: createReviewStore(storage),
        tickets: createTicketOrderStore(storage),
      };

      let result: T;
      try {
        result = operation(stores);
        if ((typeof result === "object" && result !== null || typeof result === "function") &&
            "then" in result && typeof result.then === "function") {
          throw new Error("Local store operations must be synchronous.");
        }
      } finally {
        active = false;
      }
      checkSession();
      if (changed) await AsyncStorage.setItem(storageKey, JSON.stringify(snapshot));
      checkSession();
      return result;
    });
    pending = task.then(() => undefined, () => undefined);
    return task;
  };
}

export { createLocalStoreAccess };
export type { LocalStoreAccess, LocalStores };
