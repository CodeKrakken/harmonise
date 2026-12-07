import { validateProfile } from "../../../shared.functions";
import type {
  LocalAccount,
  Profile,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-profiles";

type ProfileStore = {
  getAll: () => Profile[];
  getById: (id: string) => Profile | undefined;
  save: (profile: Profile) => void;
  remove: (id: string) => void;
};

type ProfileStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isProfile(value: unknown): value is Profile {
  if (!isObject(value)) {
    return false;
  }

  if (
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.location !== "string" ||
    typeof value.description !== "string" ||
    typeof value.genre !== "string" ||
    typeof value.profileImage !== "string" ||
    typeof value.contactEmail !== "string" ||
    typeof value.additionalInfo !== "string" ||
    (
      value.isBasic !== undefined &&
      typeof value.isBasic !== "boolean"
    ) ||
    !Array.isArray(value.completedEvents) ||
    !isObject(value.reputation) ||
    typeof value.reputation.average !== "number" ||
    typeof value.reputation.reviewCount !== "number"
  ) {
    return false;
  }

  if (value.accountType === "band") {
    return (
      typeof value.website === "string" &&
      Array.isArray(value.socialLinks) &&
      Array.isArray(value.mediaLinks) &&
      typeof value.technicalDetails === "string"
    );
  }

  if (value.accountType === "promoter") {
    return (
      Array.isArray(value.eventHistory) &&
      typeof value.typicalEventSizes === "string"
    );
  }

  if (value.accountType === "venue") {
    return (
      typeof value.capacity === "number" &&
      typeof value.address === "string" &&
      Array.isArray(value.facilities)
    );
  }

  return false;
}

function createBasicProfile(
  account: LocalAccount,
): Profile {
  const base = {
    id: account.id,
    accountType: account.accountType,
    name: account.username,
    location: "",
    description: "",
    genre: "",
    profileImage: "",
    contactEmail: account.email,
    reputation: { average: 0, reviewCount: 0 },
    completedEvents: [],
    additionalInfo: "",
    isBasic: true,
  };

  if (account.accountType === "band") {
    return {
      ...base,
      accountType: "band",
      website: "",
      socialLinks: [],
      mediaLinks: [],
      technicalDetails: "",
    };
  }

  if (account.accountType === "promoter") {
    return {
      ...base,
      accountType: "promoter",
      eventHistory: [],
      typicalEventSizes: "",
    };
  }

  return {
    ...base,
    accountType: "venue",
    capacity: 0,
    address: "",
    facilities: [],
  };
}

function readProfiles(storage: ProfileStorage): Profile[] {
  const stored = storage.getItem(STORAGE_KEY);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Stored profiles are invalid.",
      { cause: error },
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error("Stored profiles are invalid.");
  }

  const profiles = parsed.filter(isProfile);

  if (
    profiles.length !== parsed.length ||
    profiles.some(
      (profile) => validateProfile(profile).length > 0,
    )
  ) {
    throw new Error("Stored profiles are invalid.");
  }

  return profiles;
}

function createProfileStore(
  storage: ProfileStorage,
): ProfileStore {
  function getAll(): Profile[] {
    return readProfiles(storage);
  }

  function getById(id: string): Profile | undefined {
    return getAll().find((profile) => profile.id === id);
  }

  function save(profile: Profile): void {
    const errors = validateProfile(profile);

    if (errors.length > 0) {
      throw new Error(errors[0]);
    }

    const profiles = getAll();
    const updated = [
      ...profiles.filter(
        (existing) => existing.id !== profile.id,
      ),
      profile,
    ];

    storage.setItem(
      STORAGE_KEY,
      JSON.stringify(updated),
    );
  }

  function remove(id: string): void {
    const profiles = getAll();
    const remaining = profiles.filter(
      (profile) => profile.id !== id,
    );

    if (remaining.length !== profiles.length) {
      storage.setItem(
        STORAGE_KEY,
        JSON.stringify(remaining),
      );
    }
  }

  return { getAll, getById, save, remove };
}

export { createBasicProfile, createProfileStore };
