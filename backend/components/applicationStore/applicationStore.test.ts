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
  username: "The Night Owls",
  email: "band@example.com",
  accountType: "band",
};

const promoter: LocalAccount = {
  id: "promoter-1",
  username: "North Star",
  email: "promoter@example.com",
  accountType: "promoter",
};

const secondBand: LocalAccount = {
  id: "band-2",
  username: "The Second Band",
  email: "second@example.com",
  accountType: "band",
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
      bandName: band.username,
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

  it("allows only one active invitation per slot", () => {
    const store = createApplicationStore(localStorage);
    const first = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    const second = store.submit({
      event,
      slot,
      applicant: secondBand,
      message: "",
    });

    expect(store.invite({
      applicationId: first.id,
      promoter,
      event,
    })).toMatchObject({
      status: "invited",
      eventId: event.id,
      slotId: slot.id,
    });
    expect(() => store.invite({
      applicationId: second.id,
      promoter,
      event,
    })).toThrow(
      "An invitation is already pending for this slot.",
    );
  });

  it("rejects invitations for missing, foreign, closed, filled, or already-invited applications", () => {
    const store = createApplicationStore(localStorage);
    const application = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });

    expect(() => store.invite({
      applicationId: "missing-application",
      promoter,
      event,
    })).toThrow("Application not found.");
    expect(() => store.invite({
      applicationId: application.id,
      promoter: band,
      event,
    })).toThrow("Only promoters can manage applications.");
    expect(() => store.invite({
      applicationId: application.id,
      promoter,
      event: { ...event, promoterId: "another-promoter" },
    })).toThrow("This application does not belong to your events.");
    expect(() => store.invite({
      applicationId: application.id,
      promoter,
      event: { ...event, status: "draft" },
    })).toThrow("This performance slot is not available.");
    expect(() => store.invite({
      applicationId: application.id,
      promoter,
      event: {
        ...event,
        slots: event.slots.map((eventSlot) => ({
          ...eventSlot,
          status: "filled",
        })),
      },
    })).toThrow("This performance slot is not available.");

    store.invite({
      applicationId: application.id,
      promoter,
      event,
    });
    expect(() => store.invite({
      applicationId: application.id,
      promoter,
      event,
    })).toThrow(
      "Only pending applications can receive an invitation.",
    );
  });

  it("lets a band decline an invitation so another can be invited", () => {
    const store = createApplicationStore(localStorage);
    const first = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    const second = store.submit({
      event,
      slot,
      applicant: secondBand,
      message: "",
    });

    store.invite({
      applicationId: first.id,
      promoter,
      event,
    });
    const declined = store.respondToInvitation({
      applicationId: first.id,
      band,
      event,
      decision: "decline",
    });

    expect(declined.status).toBe("declined");
    expect(store.getConfirmedBookings()).toEqual([]);
    expect(store.invite({
      applicationId: second.id,
      promoter,
      event,
    }).status).toBe("invited");
  });

  it("confirms bookings and preserves other pending applications", () => {
    const store = createApplicationStore(localStorage);
    const selected = store.submit({
      event,
      slot,
      applicant: band,
      message: "We would love to play.",
    });
    const other = store.submit({
      event,
      slot,
      applicant: secondBand,
      message: "",
    });
    const third = store.submit({
      event,
      slot,
      applicant: { ...secondBand, id: "band-4" },
      message: "",
    });

    store.invite({
      applicationId: selected.id,
      promoter,
      event,
    });
    const accepted = store.respondToInvitation({
      applicationId: selected.id,
      band,
      event,
      decision: "accept",
    });

    expect(accepted).toMatchObject({
      status: "accepted",
      booking: {
        applicationId: selected.id,
        eventId: event.id,
        slotId: slot.id,
        bandId: band.id,
        promoterId: promoter.id,
        financialTerms: slot.financialTerms,
        status: "confirmed",
      },
    });
    expect(store.getConfirmedBookings()).toEqual([
      accepted.booking,
    ]);
    expect(
      store.getAll().find((application) =>
        application.id === other.id,
      )?.status,
    ).toBe("pending");
    expect(
      store.getAll().find((application) =>
        application.id === third.id,
      )?.status,
    ).toBe("pending");
    expect(() => store.submit({
      event,
      slot,
      applicant: {
        ...secondBand,
        id: "band-3",
      },
      message: "",
    })).toThrow("This performance slot is not available.");
  });

  it("declines selected applications in bulk without auto-declining others", () => {
    const store = createApplicationStore(localStorage);
    const first = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    const second = store.submit({
      event,
      slot,
      applicant: secondBand,
      message: "",
    });

    const declined = store.declineMany({
      applicationIds: [first.id, second.id],
      promoter,
      events: [event],
    });

    expect(declined.map((application) => application.status))
      .toEqual(["declined", "declined"]);
  });

  it("allows a promoter to decline an application they own", () => {
    const store = createApplicationStore(localStorage);
    const application = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });

    expect(store.decline({
      applicationId: application.id,
      promoter,
      events: [event],
    }).status).toBe("declined");
    expect(() => store.decline({
      applicationId: application.id,
      promoter: {
        ...promoter,
        id: "another-promoter",
      },
      events: [event],
    })).toThrow("This application does not belong to your events.");
  });

  it("creates a confirmed booking when the invited band accepts", () => {
    const store = createApplicationStore(localStorage);
    const eventWithVenue = {
      ...event,
      venueId: "venue-1",
    };
    const eventSlot = eventWithVenue.slots[0];
    const application = store.submit({
      event: eventWithVenue,
      slot: eventSlot,
      applicant: band,
      message: "",
    });

    store.invite({
      applicationId: application.id,
      promoter,
      event: eventWithVenue,
    });
    const accepted = store.respondToInvitation({
      applicationId: application.id,
      band,
      event: eventWithVenue,
      decision: "accept",
    });

    expect(accepted.status).toBe("accepted");
    expect(accepted.booking).toMatchObject({
      applicationId: application.id,
      eventId: event.id,
      slotId: slot.id,
      bandId: band.id,
      promoterId: promoter.id,
      venueId: "venue-1",
      eventTitle: event.title,
      slotTitle: eventSlot.title,
      financialTerms: eventSlot.financialTerms,
      status: "confirmed",
    });
    expect(store.getConfirmedBookings())
      .toEqual([accepted.booking]);
  });

  it("requires the invited band to respond to an invitation", () => {
    const store = createApplicationStore(localStorage);
    const application = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });

    store.invite({
      applicationId: application.id,
      promoter,
      event,
    });

    expect(() => store.respondToInvitation({
      applicationId: application.id,
      band: secondBand,
      event,
      decision: "accept",
    })).toThrow("This invitation does not belong to your band.");
  });

  it("rejects responses from non-bands and inactive or stale invitations", () => {
    const store = createApplicationStore(localStorage);
    const application = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });

    expect(() => store.respondToInvitation({
      applicationId: application.id,
      band: promoter,
      event,
      decision: "accept",
    })).toThrow("Only bands can respond to invitations.");
    expect(() => store.respondToInvitation({
      applicationId: application.id,
      band,
      event,
      decision: "accept",
    })).toThrow("This invitation is no longer active.");

    store.invite({
      applicationId: application.id,
      promoter,
      event,
    });
    expect(() => store.respondToInvitation({
      applicationId: application.id,
      band,
      event: { ...event, id: "another-event" },
      decision: "accept",
    })).toThrow("This invitation is no longer active.");
    expect(() => store.respondToInvitation({
      applicationId: application.id,
      band,
      event: { ...event, slots: [] },
      decision: "decline",
    })).toThrow("This performance slot is not available.");
  });

  it("prevents accepting an invitation when the slot was already booked", () => {
    const store = createApplicationStore(localStorage);
    const acceptedApplication = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    const waitingApplication = store.submit({
      event,
      slot,
      applicant: secondBand,
      message: "",
    });

    store.invite({
      applicationId: acceptedApplication.id,
      promoter,
      event,
    });
    store.respondToInvitation({
      applicationId: acceptedApplication.id,
      band,
      event,
      decision: "accept",
    });

    const applications = store.getAll();
    const storedWaitingApplication = applications.find(
      (application) => application.id === waitingApplication.id,
    );
    expect(storedWaitingApplication).toBeDefined();
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify(applications.map((application) =>
        application.id === waitingApplication.id
          ? {
              ...application,
              status: "invited",
              invitedAt: "2027-01-04T00:00:00.000Z",
            }
          : application,
      )),
    );

    expect(() => store.respondToInvitation({
      applicationId: waitingApplication.id,
      band: secondBand,
      event,
      decision: "accept",
    })).toThrow("This performance slot is not available.");
  });

  it("declines selected applications in bulk without partial changes", () => {
    const store = createApplicationStore(localStorage);
    const first = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    const second = store.submit({
      event,
      slot,
      applicant: secondBand,
      message: "",
    });

    expect(() => store.declineMany({
      applicationIds: [
        first.id,
        second.id,
        "missing-application",
      ],
      promoter,
      events: [event],
    })).toThrow("One or more applications cannot be declined.");
    expect(store.getAll().map((application) =>
      application.status,
    )).toEqual(["pending", "pending"]);
  });

  it("returns no declined applications when the bulk selection is empty", () => {
    const store = createApplicationStore(localStorage);

    expect(store.declineMany({
      applicationIds: [],
      promoter,
      events: [event],
    })).toEqual([]);
    expect(store.getAll()).toEqual([]);
  });

  it("does not bulk-decline an application that is no longer pending", () => {
    const store = createApplicationStore(localStorage);
    const application = store.submit({
      event,
      slot,
      applicant: band,
      message: "",
    });
    store.invite({
      applicationId: application.id,
      promoter,
      event,
    });

    expect(() => store.declineMany({
      applicationIds: [application.id],
      promoter,
      events: [event],
    })).toThrow(
      "One or more applications cannot be declined.",
    );
    expect(store.getAll()[0].status).toBe("invited");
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
        username: "Second Band",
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
        id: "application-missing-required-fields",
      }]),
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
        bandName: band.username,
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

  it("rejects accepted applications with malformed booking terms", () => {
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        id: "application-1",
        eventId: event.id,
        slotId: slot.id,
        bandId: band.id,
        bandName: band.username,
        message: "",
        status: "accepted",
        createdAt: "2027-01-01T00:00:00.000Z",
        invitedAt: "2027-01-02T00:00:00.000Z",
        respondedAt: "2027-01-03T00:00:00.000Z",
        booking: null,
      }]),
    );

    expect(() =>
      createApplicationStore(localStorage).getAll(),
    ).toThrow("Stored applications are invalid.");

    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        id: "application-1",
        eventId: event.id,
        slotId: slot.id,
        bandId: band.id,
        bandName: band.username,
        message: "",
        status: "accepted",
        createdAt: "2027-01-01T00:00:00.000Z",
        invitedAt: "2027-01-02T00:00:00.000Z",
        respondedAt: "2027-01-03T00:00:00.000Z",
        booking: {
          id: "booking-1",
          applicationId: "application-1",
          eventId: event.id,
          eventTitle: event.title,
          slotId: slot.id,
          slotTitle: slot.title,
          promoterId: promoter.id,
          bandId: band.id,
          bandName: band.username,
          startsAt: event.startsAt,
          financialTerms: { type: "unknown" },
          status: "confirmed",
          confirmedAt: "2027-01-03T00:00:00.000Z",
        },
      }]),
    );

    expect(() =>
      createApplicationStore(localStorage).getAll(),
    ).toThrow("Stored applications are invalid.");
  });
});
