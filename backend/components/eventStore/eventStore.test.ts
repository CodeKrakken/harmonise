import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { createEventStore } from "./eventStore";
import type {
  LiveEvent,
  LocalAccount,
} from "../../../shared.types";

const promoter: LocalAccount = {
  id: "promoter-1",
  username: "North Star",
  email: "promoter@example.com",
  accountType: "promoter",
};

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
  slots: [
    {
      id: "slot-1",
      startTime: "19:30",
      durationMinutes: 45,
      financialTerms: {
        type: "fixed_fee",
        amountPence: 5000,
      },
      status: "available",
    },
  ],
};

describe("createEventStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("persists an event and retrieves it by id", () => {
    const store = createEventStore(localStorage);

    store.save(event);

    expect(store.getById("event-1")).toEqual(event);
    expect(createEventStore(localStorage).getAll())
      .toEqual([event]);
  });

  it("keeps venue-free events", () => {
    const store = createEventStore(localStorage);

    store.save(event);

    expect(store.getById("event-1"))
      .not.toHaveProperty("venueId");
  });

  it("strips legacy slot labels when reading and saving events", () => {
    localStorage.setItem("live-music-events", JSON.stringify([{
      ...event, slots: [{ ...event.slots[0], title: "Old title", genre: "Old genre" }],
    }]));
    const store = createEventStore(localStorage);
    const loaded = store.getById(event.id);
    expect(loaded?.slots[0]).not.toHaveProperty("title");
    expect(loaded?.slots[0]).not.toHaveProperty("genre");
    if (!loaded) throw new Error("Expected the saved event.");
    store.save(loaded);
    expect(JSON.parse(localStorage.getItem("live-music-events") ?? "[]")[0].slots[0])
      .not.toHaveProperty("title");
  });

  it("lists events with available performance slots", () => {
    const store = createEventStore(localStorage);

    store.save(event);
    store.save({
      ...event,
      id: "event-2",
      status: "draft",
    });
    store.save({
      ...event,
      id: "event-3",
      slots: event.slots.map((slot) => ({
        ...slot,
        status: "filled",
      })),
    });

    expect(store.getAvailable()).toEqual([event]);
  });

  it("returns no event for an unknown id", () => {
    const store = createEventStore(localStorage);

    expect(store.getById("missing")).toBeUndefined();
  });

  it("updates an event without duplicating it", () => {
    const store = createEventStore(localStorage);

    store.save(event);
    store.save({ ...event, title: "Updated night" });

    expect(store.getAll()).toHaveLength(1);
    expect(store.getById("event-1")?.title)
      .toBe("Updated night");
  });

  it("rejects events without required details", () => {
    const store = createEventStore(localStorage);

    expect(() => store.save({
      ...event,
      title: " ",
    })).toThrow("Add an event title.");
  });

  it("requires a promoter, description, date and location", () => {
    const store = createEventStore(localStorage);

    expect(() => store.save({
      ...event,
      promoterId: " ",
    })).toThrow("An event promoter is required.");

    expect(() => store.save({
      ...event,
      description: "",
    })).toThrow("Add an event description.");

    expect(() => store.save({
      ...event,
      startsAt: "not-a-date",
    })).toThrow("Enter a valid event date and time.");

    expect(() => store.save({
      ...event,
      location: " ",
    })).toThrow("Add an event location.");
  });

  it("rejects invalid ticket price and capacity", () => {
    const store = createEventStore(localStorage);

    expect(() => store.save({
      ...event,
      ticketPricePence: -1,
    })).toThrow("Ticket price cannot be negative.");

    expect(() => store.save({
      ...event,
      capacity: 0,
    })).toThrow("Event capacity must be positive.");
  });

  it("rejects invalid performance slots", () => {
    const store = createEventStore(localStorage);

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        durationMinutes: 0,
      }],
    })).toThrow("Slot duration must be positive.");
  });

  it("accepts slots without labels but requires a valid start time", () => {
    const store = createEventStore(localStorage);

    expect(() => store.save(event)).not.toThrow();

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        startTime: "25:90",
      }],
    })).toThrow("Enter a valid slot start time.");
  });

  it("rejects financial terms outside valid ranges", () => {
    const store = createEventStore(localStorage);

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        financialTerms: {
          type: "fixed_fee",
          amountPence: -1,
        },
      }],
    })).toThrow("Fixed fee cannot be negative.");

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        financialTerms: {
          type: "percentage_ticket_revenue",
          percentage: 101,
          basis: "gross",
        },
      }],
    })).toThrow("Percentage must be between 0 and 100.");

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        financialTerms: {
          type: "door_split",
          bandPercentage: 101,
        },
      }],
    })).toThrow("Percentage must be between 0 and 100.");

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        financialTerms: {
          type: "guaranteed_minimum_plus_percentage",
          minimumPence: -1,
          percentage: 40,
          basis: "gross",
        },
      }],
    })).toThrow("Guaranteed minimum cannot be negative.");

    expect(() => store.save({
      ...event,
      slots: [{
        ...event.slots[0],
        financialTerms: {
          type: "guaranteed_minimum_plus_percentage",
          minimumPence: 3000,
          percentage: 101,
          basis: "gross",
        },
      }],
    })).toThrow("Percentage must be between 0 and 100.");
  });

  it("accepts each supported financial arrangement", () => {
    const store = createEventStore(localStorage);
    const arrangements = [
      {
        type: "fixed_fee",
        amountPence: 5000,
      },
      {
        type: "percentage_ticket_revenue",
        percentage: 30,
        basis: "gross",
      },
      {
        type: "door_split",
        bandPercentage: 60,
      },
      {
        type: "guaranteed_minimum_plus_percentage",
        minimumPence: 3000,
        percentage: 40,
        basis: "gross",
      },
      { type: "no_guarantee" },
    ] as const;

    arrangements.forEach((financialTerms, index) => {
      store.save({
        ...event,
        id: `event-${index}`,
        slots: [{
          ...event.slots[0],
          id: `slot-${index}`,
          financialTerms,
        }],
      });
    });

    expect(store.getAll()).toHaveLength(5);
  });

  it("keeps a completed event with a cancelled slot", () => {
    const store = createEventStore(localStorage);
    const completedEvent = {
      ...event,
      venueId: "venue-1",
      status: "completed" as const,
      slots: event.slots.map((slot) => ({
        ...slot,
        status: "cancelled" as const,
      })),
    };

    store.save(completedEvent);

    expect(store.getById("event-1"))
      .toEqual(completedEvent);
  });

  it("allows the event promoter to complete a past event", () => {
    const store = createEventStore(localStorage);
    const pastEvent = {
      ...event,
      startsAt: new Date(
        Date.now() - 86_400_000,
      ).toISOString(),
    };
    store.save(pastEvent);

    expect(store.complete(event.id, promoter))
      .toMatchObject({
        ...pastEvent,
        status: "completed",
      });
    expect(store.getAvailable()).toEqual([]);
  });

  it("rejects completion by another account or for a future event", () => {
    const store = createEventStore(localStorage);
    store.save(event);

    expect(() => store.complete(event.id, {
      ...promoter,
      id: "another-promoter",
    })).toThrow("This event does not belong to you.");

    expect(() => store.complete(event.id, {
      ...promoter,
      accountType: "band",
    })).toThrow("Only promoters can complete events.");

    expect(() => store.complete(event.id, promoter))
      .toThrow("An event cannot be completed before it starts.");
  });

  it("rejects unknown and non-open events", () => {
    const store = createEventStore(localStorage);
    store.save({
      ...event,
      status: "cancelled",
    });

    expect(() => store.complete("missing", promoter))
      .toThrow("Event not found.");
    expect(() => store.complete(event.id, promoter))
      .toThrow("Only open events can be completed.");
  });

  it("rejects malformed stored event data", () => {
    localStorage.setItem("live-music-events", "{bad");

    expect(() => createEventStore(localStorage).getAll())
      .toThrow("Stored events are invalid.");
  });

  it("rejects stored values that are not valid events", () => {
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([null]),
    );

    expect(() => createEventStore(localStorage).getAll())
      .toThrow("Stored events are invalid.");
  });

  it("rejects stored performance slots that are not objects", () => {
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{ ...event, slots: [null] }]),
    );

    expect(() => createEventStore(localStorage).getAll())
      .toThrow("Stored events are invalid.");
  });

  it("rejects stored financial terms that are not objects", () => {
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{
        ...event,
        slots: [{
          ...event.slots[0],
          financialTerms: null,
        }],
      }]),
    );

    expect(() => createEventStore(localStorage).getAll())
      .toThrow("Stored events are invalid.");
  });

  it("rejects stored data that is not an array", () => {
    localStorage.setItem(
      "live-music-events",
      JSON.stringify({}),
    );

    expect(() => createEventStore(localStorage).getAll())
      .toThrow("Stored events are invalid.");
  });
});
