import { beforeEach, describe, expect, it } from "vitest";

import {
  createBasicProfile,
  createProfileStore,
} from "./profileStore";
import { sampleProfiles } from "../../../shared.data";
import type {
  BandProfile,
  LocalAccount,
} from "../../../shared.types";

const band: BandProfile = {
  id: "band-1",
  accountType: "band",
  name: "The Night Owls",
  location: "Hackney, London",
  description: "Independent soul band.",
  genre: "Soul",
  profileImage: "",
  contactEmail: "band@example.com",
  reputation: { average: 0, reviewCount: 0 },
  completedEvents: [],
  additionalInfo: "",
  website: "",
  socialLinks: [],
  mediaLinks: [],
  technicalDetails: "",
};

const accounts: LocalAccount[] = [
  {
    id: "new-band",
    username: "New Band",
    email: "band@example.com",
    accountType: "band",
  },
  {
    id: "new-promoter",
    username: "New Promoter",
    email: "promoter@example.com",
    accountType: "promoter",
  },
  {
    id: "new-venue",
    username: "New Venue",
    email: "venue@example.com",
    accountType: "venue",
  },
];

describe("createProfileStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("returns no profiles when storage is empty", () => {
    const store = createProfileStore(localStorage);

    expect(store.getAll()).toEqual([]);
  });

  it("persists profiles and finds them by id", () => {
    const store = createProfileStore(localStorage);

    store.save(band);

    expect(store.getById("band-1")).toEqual(band);
    expect(createProfileStore(localStorage).getAll())
      .toEqual([band]);
  });

  it("returns undefined for an unknown profile id", () => {
    const store = createProfileStore(localStorage);

    expect(store.getById("missing")).toBeUndefined();
  });

  it("updates an existing profile without duplicating it", () => {
    const store = createProfileStore(localStorage);

    store.save(band);
    store.save({ ...band, name: "Night Owls" });

    expect(store.getAll()).toHaveLength(1);
    expect(store.getById("band-1")?.name)
      .toBe("Night Owls");
  });

  it("removes one profile without affecting other profiles", () => {
    const store = createProfileStore(localStorage);
    store.save(band);
    store.save(sampleProfiles[0]);

    store.remove(sampleProfiles[0].id);
    store.remove("missing-profile");

    expect(store.getAll()).toEqual([band]);
  });

  it("persists each supported profile type", () => {
    const store = createProfileStore(localStorage);

    sampleProfiles.forEach((profile) => store.save(profile));

    expect(store.getAll()).toEqual(sampleProfiles);
  });

  it("creates valid basic profiles for every account type", () => {
    const store = createProfileStore(localStorage);
    const profiles = accounts.map(createBasicProfile);

    profiles.forEach((profile) => store.save(profile));

    expect(store.getAll()).toEqual(profiles);
    expect(profiles).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: "new-band",
        accountType: "band",
        isBasic: true,
      }),
      expect.objectContaining({
        id: "new-promoter",
        accountType: "promoter",
        isBasic: true,
      }),
      expect.objectContaining({
        id: "new-venue",
        accountType: "venue",
        isBasic: true,
      }),
    ]),
    );
  });

  it("rejects invalid profiles", () => {
    const store = createProfileStore(localStorage);

    expect(() => store.save({
      ...band,
      contactEmail: "bad",
    })).toThrow("Enter a valid contact email.");
  });

  it("surfaces malformed stored profile data", () => {
    localStorage.setItem(
      "live-music-profiles",
      "{invalid",
    );

    const store = createProfileStore(localStorage);

    expect(() => store.getAll()).toThrow(
      "Stored profiles are invalid.",
    );
  });

  it("rejects stored values with an unknown account type", () => {
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify([{ ...band, accountType: "artist" }]),
    );

    expect(() => createProfileStore(localStorage).getAll())
      .toThrow("Stored profiles are invalid.");
  });

  it("rejects stored data that is not an array", () => {
    localStorage.setItem("live-music-profiles", "{}");

    expect(() => createProfileStore(localStorage).getAll())
      .toThrow("Stored profiles are invalid.");
  });

  it("rejects values that are not profile objects", () => {
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify([null]),
    );

    expect(() => createProfileStore(localStorage).getAll())
      .toThrow("Stored profiles are invalid.");
  });

  it("rejects structurally incomplete profiles", () => {
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify([{ ...band, name: 5 }]),
    );

    expect(() => createProfileStore(localStorage).getAll())
      .toThrow("Stored profiles are invalid.");
  });

  it("rejects stored profiles that fail validation", () => {
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify([
        { ...band, contactEmail: "not-an-email" },
      ]),
    );

    expect(() => createProfileStore(localStorage).getAll())
      .toThrow("Stored profiles are invalid.");
  });
});
