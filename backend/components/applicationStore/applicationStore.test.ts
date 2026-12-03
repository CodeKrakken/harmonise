import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import {
  createApplicationStore,
} from "./applicationStore";
import type {
  LocalAccount,
  LiveEvent,
} from "../../../shared.types";

const band: LocalAccount = {
  id: "band-1",
  name: "The Night Owls",
  email: "band@example.com",
  accountType: "band",
};

const promoter: LocalAccount = {
  id: "promoter-1",
  name: "North Star",
  email: "promoter@example.com",
  accountType: "promoter",
};

const event: LiveEvent = {
  id: "event-1",
  promoterId: promoter.id,
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: [
    {
      id: "slot-1",
      title: "Opening act",
      genre: "Soul",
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

const slot = event.slots[0];

describe("createApplicationStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("stores an application for the band", () => {
    const store = createApplicationStore(localStorage);

    const application = store.submit({
      event,
      slot,
      applicant: band,
      message: "We would love to play.",
    });

    expect(application).toMatchObject({
      eventId: event.id,
      slotId: slot.id,
      bandId: band.id,
      bandName: band.name,
      message: "We would love to play.",
      status: "pending",
    });
    expect(store.getByBandId(band.id))
      .toEqual([application]);
  });

  it("persists applications across store instances", () => {
    const store = createApplicationStore(localStorage);

    store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });

    expect(
      createApplicationStore(localStorage).getAll(),
    ).toHaveLength(1);
  });

  it("returns no applications for another band", () => {
    const store = createApplicationStore(localStorage);

    expect(store.getByBandId("another-band"))
      .toEqual([]);
  });

  it("returns applications for selected events only", () => {
    const store = createApplicationStore(localStorage);
    const secondEvent = {
      ...event,
      id: "event-2",
      slots: event.slots.map((eventSlot) => ({
        ...eventSlot,
        id: "slot-2",
      })),
    };

    const ownApplication = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    store.submit({
      event: secondEvent,
      slot: secondEvent.slots[0],
      applicant: band,
      message: "",
    });

    expect(store.getByEventIds([event.id]))
      .toEqual([ownApplication]);
    expect(store.getByEventIds([])).toEqual([]);
  });

  it("prevents a band applying to the same slot twice", () => {
    const store = createApplicationStore(localStorage);

    store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });

    expect(() => store.submit({
      event,
      slot,
      applicant: band,
      message: "Second application.",
    })).toThrow("You have already applied for this slot.");
  });

  it("allows different bands to apply to the same slot", () => {
    const store = createApplicationStore(localStorage);

    store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    store.submit({
      event,
      slot,
      applicant: {
        ...band,
        id: "band-2",
        name: "Second Band",
      },
      message: "",
    });

    expect(store.getAll()).toHaveLength(2);
  });

  it("rejects applications from non-band accounts", () => {
    const store = createApplicationStore(localStorage);

    expect(() => store.submit({
      event,
      slot,
      applicant: promoter,
      message: "",
    })).toThrow("Only bands can apply for gigs.");
  });

  it("rejects applications to closed events or slots", () => {
    const store = createApplicationStore(localStorage);

    expect(() => store.submit({
      event: { ...event, status: "draft" },
      slot,
      applicant: band,
      message: "",
    })).toThrow("This performance slot is not available.");

    expect(() => store.submit({
      event: {
        ...event,
        slots: event.slots.map((eventSlot) => ({
          ...eventSlot,
          status: "filled",
        })),
      },
      slot,
      applicant: band,
      message: "",
    })).toThrow("This performance slot is not available.");
  });

  it("rejects a slot that does not belong to the event", () => {
    const store = createApplicationStore(localStorage);

    expect(() => store.submit({
      event,
      slot: { ...slot, id: "other-slot" },
      applicant: band,
      message: "",
    })).toThrow("This performance slot is not available.");
  });

  it("surfaces malformed stored applications", () => {
    localStorage.setItem(
      "live-music-applications",
      "{invalid",
    );

    expect(() =>
      createApplicationStore(localStorage).getAll(),
    ).toThrow("Stored applications are invalid.");
  });

  it("rejects structurally invalid stored applications", () => {
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([null]),
    );

    expect(() =>
      createApplicationStore(localStorage).getAll(),
    ).toThrow("Stored applications are invalid.");

    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        id: "app-1",
        eventId: event.id,
        slotId: slot.id,
        bandId: band.id,
        bandName: band.name,
        message: "",
        status: "unknown",
        createdAt: "2027-01-01T00:00:00.000Z",
      }]),
    );

    expect(() =>
      createApplicationStore(localStorage).getAll(),
    ).toThrow("Stored applications are invalid.");

    localStorage.setItem(
      "live-music-applications",
      JSON.stringify({ not: "an array" }),
    );

    expect(() =>
      createApplicationStore(localStorage).getAll(),
    ).toThrow("Stored applications are invalid.");
  });
});
