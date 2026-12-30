import { isFinancialTerms, validateFinancialTerms } from "../../../shared.functions";
import type {
  ConfirmedBooking,
  FinancialTerms,
  GigApplication,
  LocalAccount,
  LiveEvent,
  PerformanceSlot,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-applications";

type ApplicationStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type ApplicationSubmission = {
  event: LiveEvent;
  applicant: LocalAccount;
  message: string;
};

type ApplicationInvitation = {
  applicationId: string;
  promoter: LocalAccount;
  event: LiveEvent;
  slotId: string;
  offeredTerms: FinancialTerms;
};

type InvitationResponse = {
  applicationId: string;
  band: LocalAccount;
  event: LiveEvent;
  decision: "accept" | "decline";
};

type ApplicationDecision = {
  applicationId: string;
  promoter: LocalAccount;
  events: LiveEvent[];
};

type BulkApplicationDecision = {
  applicationIds: string[];
  promoter: LocalAccount;
  events: LiveEvent[];
};

type ApplicationStore = {
  getAll: () => GigApplication[];
  getByBandId: (bandId: string) => GigApplication[];
  getByEventIds: (eventIds: string[]) => GigApplication[];
  getConfirmedBookings: () => ConfirmedBooking[];
  submit: (submission: ApplicationSubmission) => GigApplication;
  invite: (invitation: ApplicationInvitation) => GigApplication;
  respondToInvitation: (
    response: InvitationResponse,
  ) => GigApplication;
  decline: (decision: ApplicationDecision) => GigApplication;
  declineMany: (
    decision: BulkApplicationDecision,
  ) => GigApplication[];
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value))
  );
}

function isConfirmedBooking(
  value: unknown,
): value is ConfirmedBooking {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.applicationId === "string" &&
    typeof value.eventId === "string" &&
    typeof value.eventTitle === "string" &&
    typeof value.slotId === "string" &&
    typeof value.promoterId === "string" &&
    typeof value.bandId === "string" &&
    typeof value.bandName === "string" &&
    (
      value.venueId === undefined ||
      typeof value.venueId === "string"
    ) &&
    isTimestamp(value.startsAt) &&
    isFinancialTerms(value.financialTerms) &&
    value.status === "confirmed" &&
    isTimestamp(value.confirmedAt)
  );
}

function isGigApplication(
  value: unknown,
): value is GigApplication {
  if (!isObject(value)) {
    return false;
  }

  const isValidBase = (
    typeof value.id === "string" &&
    typeof value.eventId === "string" &&
    typeof value.bandId === "string" &&
    typeof value.bandName === "string" &&
    typeof value.message === "string" &&
    isTimestamp(value.createdAt)
  );

  if (!isValidBase) {
    return false;
  }

  const invitation = value.invitation;
  const validInvitation = isObject(invitation) && invitation.id === value.id &&
    invitation.eventId === value.eventId && typeof invitation.slotId === "string" &&
    isFinancialTerms(invitation.offeredTerms);

  if (value.status === "pending") {
    return (
      invitation === undefined &&
      value.invitedAt === undefined &&
      value.respondedAt === undefined &&
      value.booking === undefined
    );
  }

  if (value.status === "invited") {
    return (
      isTimestamp(value.invitedAt) &&
      validInvitation &&
      value.respondedAt === undefined &&
      value.booking === undefined
    );
  }

  if (value.status === "accepted") {
    return (
      isTimestamp(value.invitedAt) &&
      validInvitation &&
      isTimestamp(value.respondedAt) &&
      isConfirmedBooking(value.booking) &&
      value.booking.applicationId === value.id &&
      value.booking.eventId === value.eventId &&
      value.booking.slotId === invitation.slotId &&
      value.booking.bandId === value.bandId
    );
  }

  return (
    value.status === "declined" &&
    isTimestamp(value.respondedAt) &&
    (
      value.invitedAt === undefined ||
      isTimestamp(value.invitedAt)
    ) &&
    value.booking === undefined &&
    (value.invitedAt === undefined ? invitation === undefined : validInvitation)
  );
}

function readApplications(
  storage: ApplicationStorage,
): GigApplication[] {
  const stored = storage.getItem(STORAGE_KEY);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Stored applications are invalid.",
      { cause: error },
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Stored applications are invalid.");
  }

  let migrated = false;
  const applications: GigApplication[] = [];
  for (const value of parsed) {
    let application: unknown = value;
    if (isObject(value) && "slotId" in value) {
      if (typeof value.id !== "string" || typeof value.eventId !== "string" ||
        typeof value.slotId !== "string" || typeof value.bandId !== "string" ||
        typeof value.bandName !== "string" || typeof value.message !== "string" ||
        !isTimestamp(value.createdAt) ||
        !["pending", "invited", "accepted", "declined"].includes(String(value.status))) {
        throw new Error("Stored applications are invalid.");
      }
      migrated = true;
      if (value.status !== "accepted") continue;
      if (!isConfirmedBooking(value.booking) || value.booking.slotId !== value.slotId) {
        throw new Error("Stored applications are invalid.");
      }
      application = {
        id: value.id, eventId: value.eventId, bandId: value.bandId, bandName: value.bandName,
        message: value.message, status: value.status, createdAt: value.createdAt,
        invitedAt: value.invitedAt, respondedAt: value.respondedAt, booking: value.booking,
        invitation: { id: value.id, eventId: value.eventId, slotId: value.slotId,
          offeredTerms: value.booking.financialTerms },
      };
    }
    if (!isGigApplication(application)) throw new Error("Stored applications are invalid.");
    applications.push(application);
  }
  const normalized = applications.map((application) => {
    const booking = application.booking;
    return !booking ? application : {
      ...application,
      booking: {
        id: booking.id, applicationId: booking.applicationId, eventId: booking.eventId,
        eventTitle: booking.eventTitle, slotId: booking.slotId, promoterId: booking.promoterId,
        bandId: booking.bandId, bandName: booking.bandName,
        ...(booking.venueId !== undefined ? { venueId: booking.venueId } : {}),
        startsAt: booking.startsAt, financialTerms: booking.financialTerms,
        status: booking.status, confirmedAt: booking.confirmedAt,
      },
    };
  });
  if (migrated) storage.setItem(STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

function createApplicationStore(
  storage: ApplicationStorage,
): ApplicationStore {
  function getAll(): GigApplication[] {
    return readApplications(storage);
  }

  function getByBandId(bandId: string): GigApplication[] {
    return getAll().filter(
      (application) => application.bandId === bandId,
    );
  }

  function getByEventIds(
    eventIds: string[],
  ): GigApplication[] {
    const eventIdSet = new Set(eventIds);

    return getAll().filter(
      (application) => eventIdSet.has(application.eventId),
    );
  }

  function getConfirmedBookings(): ConfirmedBooking[] {
    return getAll().flatMap((application) =>
      application.status === "accepted" &&
        application.booking
        ? [application.booking]
        : [],
    );
  }

  function saveApplications(
    applications: GigApplication[],
  ): void {
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify(applications),
    );
  }

  function getApplicationIndex(
    applications: GigApplication[],
    applicationId: string,
  ): number {
    const index = applications.findIndex(
      (application) => application.id === applicationId,
    );

    if (index < 0) {
      throw new Error("Application not found.");
    }

    return index;
  }

  function assertPromoter(
    promoter: LocalAccount,
  ): void {
    if (promoter.accountType !== "promoter") {
      throw new Error(
        "Only promoters can manage applications.",
      );
    }
  }

  function assertOwnedApplication(
    application: GigApplication,
    promoter: LocalAccount,
    events: LiveEvent[],
  ): void {
    if (
      !events.some(
        (event) =>
          event.id === application.eventId &&
          event.promoterId === promoter.id,
      )
    ) {
      throw new Error(
        "This application does not belong to your events.",
      );
    }
  }

  function getAvailableSlot(
    event: LiveEvent,
    slotId: string,
  ): PerformanceSlot {
    const slot = event.slots.find(
      (item) =>
        item.id === slotId &&
        item.status === "available",
    );

    if (event.status !== "open" || !slot) {
      throw new Error(
        "This performance slot is not available.",
      );
    }

    return slot;
  }

  function submit({
    event,
    applicant,
    message,
  }: ApplicationSubmission): GigApplication {
    if (applicant.accountType !== "band") {
      throw new Error("Only bands can apply for gigs.");
    }

    if (event.status !== "open") throw new Error("This gig is not available.");

    const applications = getAll();
    const alreadyApplied = applications.some(
      (application) =>
        application.eventId === event.id &&
        application.bandId === applicant.id,
    );

    if (alreadyApplied) {
      throw new Error(
        "You have already applied for this gig.",
      );
    }

    const application: GigApplication = {
      id: globalThis.crypto.randomUUID(),
      eventId: event.id,
      bandId: applicant.id,
      bandName: applicant.username,
      message: message.trim(),
      status: "pending",
      createdAt: new Date().toISOString(),
    };

    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([...applications, application]),
    );

    return application;
  }

  function invite({
    applicationId,
    promoter,
    event,
    slotId,
    offeredTerms,
  }: ApplicationInvitation): GigApplication {
    assertPromoter(promoter);
    const applications = getAll();
    const index = getApplicationIndex(
      applications,
      applicationId,
    );
    const application = applications[index];

    if (
      application.eventId !== event.id ||
      event.promoterId !== promoter.id
    ) {
      throw new Error(
        "This application does not belong to your events.",
      );
    }

    if (application.status !== "pending") {
      throw new Error(
        "Only pending applications can receive an invitation.",
      );
    }

    const slot = getAvailableSlot(event, slotId);
    if (!isFinancialTerms(offeredTerms) || validateFinancialTerms(offeredTerms).length ||
      ((offeredTerms.type === "percentage_ticket_revenue" ||
        offeredTerms.type === "guaranteed_minimum_plus_percentage" || offeredTerms.type === "door_split") &&
        offeredTerms.basis !== "gross" && offeredTerms.basis !== "net")) {
      throw new Error("Enter valid invitation terms.");
    }
    const anotherInvitationIsPending = applications.some(
      (item) =>
        item.eventId === event.id &&
        item.invitation?.slotId === slot.id &&
        (
          item.status === "invited" ||
          item.status === "accepted"
        ),
    );

    if (anotherInvitationIsPending) {
      throw new Error(
        "An invitation is already pending for this slot.",
      );
    }

    const invited: GigApplication = {
      ...application,
      status: "invited",
      invitedAt: new Date().toISOString(),
      invitation: { id: application.id, eventId: event.id, slotId: slot.id, offeredTerms },
    };
    const updated = applications.map((item, itemIndex) =>
      itemIndex === index ? invited : item,
    );
    saveApplications(updated);

    return invited;
  }

  function respondToInvitation({
    applicationId,
    band,
    event,
    decision,
  }: InvitationResponse): GigApplication {
    if (band.accountType !== "band") {
      throw new Error(
        "Only bands can respond to invitations.",
      );
    }

    const applications = getAll();
    const index = getApplicationIndex(
      applications,
      applicationId,
    );
    const application = applications[index];
    const invitation = application.invitation;

    if (application.bandId !== band.id) {
      throw new Error(
        "This invitation does not belong to your band.",
      );
    }

    if (
      application.status !== "invited" || !invitation ||
      application.eventId !== event.id
    ) {
      throw new Error("This invitation is no longer active.");
    }

    const slot = event.slots.find(
      (item) => item.id === invitation.slotId,
    );

    if (!slot) {
      throw new Error(
        "This performance slot is not available.",
      );
    }

    const respondedAt = new Date().toISOString();
    let updatedApplication: GigApplication;

    if (decision === "decline") {
      updatedApplication = {
        ...application,
        status: "declined",
        respondedAt,
      };
    } else {
      const availableSlot = getAvailableSlot(
        event,
        slot.id,
      );
      const alreadyBooked = applications.some(
        (item) =>
          item.eventId === event.id &&
          item.invitation?.slotId === availableSlot.id &&
          item.status === "accepted",
      );

      if (alreadyBooked) {
        throw new Error(
          "This performance slot is not available.",
        );
      }

      const booking: ConfirmedBooking = {
        id: globalThis.crypto.randomUUID(),
        applicationId: application.id,
        eventId: event.id,
        eventTitle: event.title,
        slotId: availableSlot.id,
        promoterId: event.promoterId,
        bandId: band.id,
        bandName: band.username,
        ...(event.venueId
          ? { venueId: event.venueId }
          : {}),
        startsAt: event.startsAt,
        financialTerms: invitation.offeredTerms,
        status: "confirmed",
        confirmedAt: respondedAt,
      };

      updatedApplication = {
        ...application,
        status: "accepted",
        respondedAt,
        booking,
      };
    }

    const updated = applications.map((item, itemIndex) =>
      itemIndex === index ? updatedApplication : item,
    );
    saveApplications(updated);

    return updatedApplication;
  }

  function decline({
    applicationId,
    promoter,
    events,
  }: ApplicationDecision): GigApplication {
    const applicationIds: [string] = [applicationId];
    const declined = declineMany({
      applicationIds,
      promoter,
      events,
    });
    const [application] = declined;
    return application;
  }

  function declineMany(
    decision: BulkApplicationDecision & {
      applicationIds: [string, ...string[]];
    },
  ): [GigApplication, ...GigApplication[]];
  function declineMany(
    decision: BulkApplicationDecision,
  ): GigApplication[];
  function declineMany({
    applicationIds,
    promoter,
    events,
  }: BulkApplicationDecision): GigApplication[] {
    assertPromoter(promoter);

    const uniqueIds = [...new Set(applicationIds)];

    if (uniqueIds.length === 0) {
      return [];
    }

    const applications = getAll();
    if (
      uniqueIds.some(
        (applicationId) =>
          !applications.some(
            (application) =>
              application.id === applicationId,
          ),
      )
    ) {
      throw new Error(
        "One or more applications cannot be declined.",
      );
    }

    const selected = uniqueIds.map((applicationId) => {
      const index = getApplicationIndex(
        applications,
        applicationId,
      );
      const application = applications[index];

      assertOwnedApplication(
        application,
        promoter,
        events,
      );

      if (application.status !== "pending") {
        throw new Error(
          "One or more applications cannot be declined.",
        );
      }

      return application;
    });

    const respondedAt = new Date().toISOString();
    const declinedApplications = selected.map(
      (application) => ({
        ...application,
        status: "declined" as const,
        respondedAt,
      }),
    );
    const declinedById = new Map(
      declinedApplications.map((application) => [
        application.id,
        application,
      ]),
    );
    const updated = applications.map(
      (application) =>
        declinedById.get(application.id) ?? application,
    );
    saveApplications(updated);

    return declinedApplications;
  }

  return {
    getAll,
    getByBandId,
    getByEventIds,
    getConfirmedBookings,
    submit,
    invite,
    respondToInvitation,
    decline,
    declineMany,
  };
}

export { createApplicationStore };
