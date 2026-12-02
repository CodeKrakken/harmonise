import { beforeEach, describe, expect, it } from "vitest";

import { createProfileStore } from "./profileStore";
import { sampleProfiles } from "../../../shared.data";
import type { BandProfile } from "../../../shared.types";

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

  it("persists each supported profile type", () => {
    const store = createProfileStore(localStorage);

    sampleProfiles.forEach((profile) => store.save(profile));

    expect(store.getAll()).toEqual(sampleProfiles);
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
