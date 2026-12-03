import type {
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
  slot: PerformanceSlot;
  applicant: LocalAccount;
  message: string;
};

type ApplicationStore = {
  getAll: () => GigApplication[];
  getByBandId: (bandId: string) => GigApplication[];
  getByEventIds: (eventIds: string[]) => GigApplication[];
  submit: (submission: ApplicationSubmission) => GigApplication;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isGigApplication(
  value: unknown,
): value is GigApplication {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.eventId === "string" &&
    typeof value.slotId === "string" &&
    typeof value.bandId === "string" &&
    typeof value.bandName === "string" &&
    typeof value.message === "string" &&
    value.status === "pending" &&
    typeof value.createdAt === "string" &&
    Number.isFinite(Date.parse(value.createdAt))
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

  if (
    !Array.isArray(parsed) ||
    !parsed.every(isGigApplication)
  ) {
    throw new Error("Stored applications are invalid.");
  }

  return parsed;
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

  function submit({
    event,
    slot,
    applicant,
    message,
  }: ApplicationSubmission): GigApplication {
    if (applicant.accountType !== "band") {
      throw new Error("Only bands can apply for gigs.");
    }

    const availableSlot = event.slots.find(
      (eventSlot) =>
        eventSlot.id === slot.id &&
        eventSlot.status === "available",
    );

    if (event.status !== "open" || !availableSlot) {
      throw new Error(
        "This performance slot is not available.",
      );
    }

    const applications = getAll();
    const alreadyApplied = applications.some(
      (application) =>
        application.eventId === event.id &&
        application.slotId === availableSlot.id &&
        application.bandId === applicant.id,
    );

    if (alreadyApplied) {
      throw new Error(
        "You have already applied for this slot.",
      );
    }

    const application: GigApplication = {
      id: globalThis.crypto.randomUUID(),
      eventId: event.id,
      slotId: availableSlot.id,
      bandId: applicant.id,
      bandName: applicant.name,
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

  return {
    getAll,
    getByBandId,
    getByEventIds,
    submit,
  };
}

export { createApplicationStore };
