import { describe, expect, it, vi } from "vitest";

import type { HasuraClient } from "./hasuraClient";
import { createAccountProfileStore } from "./accountProfileStore";
import type {
  BandProfile,
  LocalAccount,
  Profile,
  PromoterProfile,
  VenueProfile,
} from "../../shared.types";

const bandAccount: LocalAccount = {
  id: "clerk-band-1",
  username: "The Night Owls",
  email: "band@example.com",
  accountType: "band",
};

const bandProfile: BandProfile = {
  id: bandAccount.id,
  accountType: "band",
  name: bandAccount.username,
  location: "Hackney, London",
  description: "Independent soul.",
  genre: "Soul",
  profileImage: "",
  contactEmail: bandAccount.email,
  reputation: { average: 0, reviewCount: 0 },
  completedEvents: [],
  additionalInfo: "Available for London dates.",
  website: "https://nightowls.example",
  socialLinks: [{ label: "Instagram", url: "https://example.test/owls" }],
  mediaLinks: [{ label: "Live", url: "https://example.test/live" }],
  technicalDetails: "Four vocal microphones.",
};

const promoterProfile: PromoterProfile = {
  id: "clerk-promoter-1",
  accountType: "promoter",
  name: "North Star Sessions",
  location: "Camden, London",
  description: "Independent nights.",
  genre: "Alternative",
  profileImage: "",
  contactEmail: "promoter@example.com",
  reputation: { average: 4.5, reviewCount: 2 },
  completedEvents: [],
  additionalInfo: "",
  eventHistory: [],
  typicalEventSizes: "50–150",
};

const venueProfile: VenueProfile = {
  id: "clerk-venue-1",
  accountType: "venue",
  name: "The Lantern Room",
  location: "Peckham, London",
  description: "A neighbourhood live room.",
  genre: "Eclectic",
  profileImage: "",
  contactEmail: "venue@example.com",
  reputation: { average: 0, reviewCount: 0 },
  completedEvents: [],
  additionalInfo: "",
  capacity: 120,
  address: "12 Rye Lane, London",
  city: "London",
  postcode: "SE15 5BU",
  facilities: ["PA", "Drum kit"],
};

function createClient(
  handler: (
    query: string,
    variables?: Record<string, unknown>,
  ) => unknown,
): {
  client: HasuraClient;
  request: ReturnType<typeof vi.fn>;
} {
  const request = vi.fn(async (
      query: string,
      variables?: Record<string, unknown>,
    ): Promise<unknown> => handler(query, variables));
  const client: HasuraClient = {
    request: async <Data>(
      query: string,
      variables?: Record<string, unknown>,
    ): Promise<Data> =>
      await request(query, variables) as Data,
  };

  return {
    client,
    request,
  };
}

function profileRow(profile: Profile): Record<string, unknown> {
  const base = {
    id: profile.id,
    account_type: profile.accountType,
    name: profile.name,
    location: profile.location,
    description: profile.description,
    genre: profile.genre,
    profile_image: profile.profileImage,
    contact_email: profile.contactEmail,
    contact_phone: profile.contactPhone ?? null,
    reputation_average: profile.reputation.average,
    review_count: profile.reputation.reviewCount,
    completed_events: profile.completedEvents,
    additional_info: profile.additionalInfo,
    is_basic: profile.isBasic ?? false,
  };

  if (profile.accountType === "band") {
    return {
      ...base,
      band_profile: [{
        website: profile.website,
        social_links: profile.socialLinks,
        media_links: profile.mediaLinks,
        technical_details: profile.technicalDetails,
      }],
      promoter_profile: [],
      venue_profile: [],
    };
  }

  if (profile.accountType === "promoter") {
    return {
      ...base,
      band_profile: [],
      promoter_profile: [{
        event_history: profile.eventHistory,
        typical_event_sizes: profile.typicalEventSizes,
      }],
      venue_profile: [],
    };
  }

  return {
    ...base,
    band_profile: [],
    promoter_profile: [],
    venue_profile: [{
      capacity: profile.capacity,
      address: profile.address,
      city: profile.city,
      postcode: profile.postcode,
      facilities: profile.facilities,
    }],
  };
}

function successfulMutation(
  query: string,
  _variables?: Record<string, unknown>,
  accountId = bandAccount.id,
): unknown {
  const result: Record<string, unknown> = {};
  for (const match of query.matchAll(/(insert_[a-z_]+_one)\s*\(/g)) {
    const operation = match[1];
    result[operation] = operation === "insert_user_accounts_one" ||
      operation === "insert_profiles_one"
      ? { id: accountId }
      : { profile_id: accountId };
  }

  return result;
}

describe("createAccountProfileStore", () => {
  it.each([
    ["band", bandAccount, "band_profiles", {
      website: "",
      social_links: [],
      media_links: [],
      technical_details: "",
    }],
    ["promoter", {
      ...bandAccount,
      id: "clerk-promoter-atomic",
      accountType: "promoter" as const,
    }, "promoter_profiles", {
      event_history: [],
      typical_event_sizes: "",
    }],
    ["venue", {
      ...bandAccount,
      id: "clerk-venue-atomic",
      accountType: "venue" as const,
    }, "venue_profiles", {
      capacity: 0,
      address: "",
      facilities: [],
    }],
  ] as const)(
    "creates the %s account, public profile and role profile atomically",
    async (_type, account, table, roleDetails) => {
      const { client, request } = createClient((query) => {
        const result: Record<string, unknown> = {};
        for (const match of query.matchAll(/(insert_[a-z_]+_one)\(/g)) {
          const operation = match[1];
          result[operation] = operation === "insert_user_accounts_one" ||
            operation === "insert_profiles_one"
            ? { id: account.id }
            : { profile_id: account.id };
        }
        return result;
      });

      await expect(
        createAccountProfileStore(client).provisionAccount(account),
      ).resolves.toEqual(account);

      expect(request).toHaveBeenCalledOnce();
      expect(request.mock.calls[0][0]).toContain("insert_user_accounts_one");
      expect(request.mock.calls[0][0]).toContain("insert_profiles_one");
      expect(request.mock.calls[0][0]).toContain(`insert_${table}_one`);
      expect(request.mock.calls[0][1]).toMatchObject({
        account: {
          email: account.email,
          name: account.username,
          account_type: account.accountType,
        },
        profile: {
          account_type: account.accountType,
          name: account.username,
          contact_email: account.email,
        },
        details: roleDetails,
      });
    },
  );

  it("provisions a Clerk account and its role-specific profile in one request", async () => {
    const { client, request } = createClient(successfulMutation);
    const store = createAccountProfileStore(client);

    await expect(store.provisionAccount(bandAccount))
      .resolves.toEqual(bandAccount);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toContain("insert_user_accounts_one");
    expect(request.mock.calls[0][0]).toContain("insert_profiles_one");
    expect(request.mock.calls[0][0]).toContain("insert_band_profiles_one");
    expect(request.mock.calls[0][1]).toEqual({
      account: {
        email: bandAccount.email,
        name: bandAccount.username,
        account_type: "band",
      },
      profile: {
        account_type: "band",
        name: bandAccount.username,
        contact_email: bandAccount.email,
      },
      details: {
        website: "",
        social_links: [],
        media_links: [],
        technical_details: "",
      },
    });
  });

  it.each([
    ["promoter", {
      ...bandAccount,
      id: "clerk-promoter-2",
      accountType: "promoter" as const,
    }],
    ["venue", {
      ...bandAccount,
      id: "clerk-venue-2",
      accountType: "venue" as const,
    }],
  ])("provisions %s accounts with matching role details", async (
    accountType,
    account,
  ) => {
    const { client, request } = createClient(
      (query, variables) =>
        successfulMutation(query, variables, account.id),
    );

    await expect(
      createAccountProfileStore(client).provisionAccount(account),
    ).resolves.toEqual(account);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0])
      .toContain(`insert_${accountType}_profiles_one`);
  });

  it("reads public profiles for every account type", async () => {
    const profiles = [
      bandProfile,
      promoterProfile,
      venueProfile,
    ];
    const { client } = createClient(() => ({
      profiles: profiles.map(profileRow),
    }));
    const store = createAccountProfileStore(client);

    await expect(store.getAllProfiles()).resolves.toEqual(profiles);
  });

  it("maps optional phone, basic-profile and completed-event fields", async () => {
    const event = {
      id: "event-1",
      name: "Launch night",
      date: "2025-01-01",
    };
    const row = {
      ...profileRow(bandProfile),
      contact_phone: "+44 7000 000000",
      is_basic: true,
      completed_events: [event],
    };
    const { client } = createClient(() => ({ profiles: [row] }));

    await expect(
      createAccountProfileStore(client).getAllProfiles(),
    ).resolves.toMatchObject([{
      contactPhone: "+44 7000 000000",
      isBasic: true,
      completedEvents: [event],
    }]);
  });

  it("returns no account when the Clerk user has not been provisioned", async () => {
    const { client } = createClient(() => ({
      user_accounts_by_pk: null,
    }));

    await expect(
      createAccountProfileStore(client)
        .getAccountById("unprovisioned-user"),
    ).resolves.toBeUndefined();
  });

  it("reads the account identity associated with a Clerk user id", async () => {
    const { client, request } = createClient(() => ({
      user_accounts_by_pk: {
        id: bandAccount.id,
        name: bandAccount.username,
        email: bandAccount.email,
        account_type: bandAccount.accountType,
      },
    }));
    const store = createAccountProfileStore(client);

    await expect(store.getAccountById(bandAccount.id))
      .resolves.toEqual(bandAccount);
    expect(request.mock.calls[0][1])
      .toEqual({ id: bandAccount.id });
    expect(request.mock.calls[0][0])
      .toContain("name");
    expect(request.mock.calls[0][0])
      .not.toContain("username");
  });

  it("rejects account data returned for a different Clerk user id", async () => {
    const { client } = createClient(() => ({
      user_accounts_by_pk: {
        id: "another-clerk-user",
        name: "Another account",
        email: "another@example.com",
        account_type: "venue",
      },
    }));

    await expect(
      createAccountProfileStore(client).getAccountById(bandAccount.id),
    ).rejects.toThrow("Hasura returned an account for a different user.");
  });

  it("returns undefined for a missing profile id", async () => {
    const { client } = createClient(() => ({ profiles: [] }));

    await expect(
      createAccountProfileStore(client)
        .getProfileById("missing-profile"),
    ).resolves.toBeUndefined();
  });

  it("rejects malformed profiles returned from Hasura", async () => {
    const { client } = createClient(() => ({
      profiles: [{
        ...profileRow(bandProfile),
        account_type: "artist",
      }],
    }));

    await expect(
      createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned an invalid profile.");
  });

  it("rejects non-object profile rows", async () => {
    const { client } = createClient(() => ({
    profiles: [null],
    }));

    await expect(
    createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned an invalid profile.");
  });

  it("rejects invalid profile envelope fields", async () => {
    const { client } = createClient(() => ({
    profiles: [{
      ...profileRow(bandProfile),
      is_basic: "false",
    }],
    }));

    await expect(
    createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned an invalid profile.");
  });

  it("rejects fields with invalid GraphQL scalar types", async () => {
    const { client } = createClient(() => ({
    profiles: [{
      ...profileRow(bandProfile),
      name: 7,
    }],
    }));

    await expect(
    createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned an invalid profile.");
  });

  it.each([
    ["invalid reputation number", {
    ...profileRow(bandProfile),
    reputation_average: "not-a-number",
    }],
    ["empty reputation number", {
    ...profileRow(bandProfile),
    reputation_average: "",
    }],
    ["non-integer review count", {
    ...profileRow(bandProfile),
    review_count: 1.5,
    }],
    ["invalid completed event", {
    ...profileRow(bandProfile),
    completed_events: [null],
    }],
    ["malformed completed event", {
    ...profileRow(bandProfile),
    completed_events: [{
      id: "event-1",
      name: 7,
      date: "2025-01-01",
    }],
    }],
    ["missing related profile", {
    ...profileRow(bandProfile),
    band_profile: [],
    }],
    ["invalid social link", {
    ...profileRow(bandProfile),
    band_profile: [{
      website: bandProfile.website,
      social_links: [null],
      media_links: bandProfile.mediaLinks,
      technical_details: bandProfile.technicalDetails,
    }],
    }],
    ["invalid media link", {
    ...profileRow(bandProfile),
    band_profile: [{
      website: bandProfile.website,
      social_links: bandProfile.socialLinks,
      media_links: [null],
      technical_details: bandProfile.technicalDetails,
    }],
    }],
    ["invalid event history", {
    ...profileRow(promoterProfile),
    promoter_profile: [{
      event_history: [null],
      typical_event_sizes: promoterProfile.typicalEventSizes,
    }],
    }],
    ["invalid contact phone", {
    ...profileRow(bandProfile),
    contact_phone: 7,
    }],
    ["fractional venue capacity", {
    ...profileRow(venueProfile),
    venue_profile: [{
      capacity: 120.5,
      address: venueProfile.address,
      facilities: venueProfile.facilities,
    }],
    }],
    ["non-string venue facility", {
    ...profileRow(venueProfile),
    venue_profile: [{
      capacity: venueProfile.capacity,
      address: venueProfile.address,
      facilities: [1],
    }],
    }],
  ])("rejects malformed profile data: %s", async (_label, row) => {
    const { client } = createClient(() => ({ profiles: [row] }));

    await expect(
    createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned an invalid profile.");
  });

  it("rejects profile fields that fail shared profile validation", async () => {
    const invalidRow = {
    ...profileRow(bandProfile),
    name: " ",
    };
    const { client } = createClient(() => ({
    profiles: [invalidRow],
    }));

    await expect(
    createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned an invalid profile.");
  });

  it("rejects a malformed profiles collection", async () => {
    const { client } = createClient(() => ({
    profiles: null,
    }));

    await expect(
    createAccountProfileStore(client).getAllProfiles(),
    ).rejects.toThrow("Hasura returned invalid profiles.");
  });

  it("saves the matching role-specific profile fields", async () => {
    const { client, request } = createClient(() => ({
      insert_profiles_one: { id: venueProfile.id },
      insert_venue_profiles_one: { profile_id: venueProfile.id },
    }));
    const store = createAccountProfileStore(client);

    await store.saveProfile(venueProfile);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0])
      .toContain("insert_profiles_one");
    expect(request.mock.calls[0][0])
      .toContain("insert_venue_profiles_one");
    expect(request.mock.calls[0][1]).toMatchObject({
      details: {
        address: venueProfile.address,
        capacity: 120,
        facilities: ["PA", "Drum kit"],
      },
    });
  });

  it("saves band-specific profile fields", async () => {
    const { client, request } = createClient(() => ({
      insert_profiles_one: { id: bandProfile.id },
      insert_band_profiles_one: { profile_id: bandProfile.id },
    }));

    await createAccountProfileStore(client).saveProfile(bandProfile);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][1]).not.toHaveProperty("profile.id");
    expect(request.mock.calls[0][1]).not.toHaveProperty("details.profile_id");
    expect(request.mock.calls[0][0])
      .toContain("insert_band_profiles_one");
    expect(request.mock.calls[0][1]).toMatchObject({
      details: {
        website: bandProfile.website,
        technical_details: bandProfile.technicalDetails,
      },
    });
  });

  it("saves promoter-specific profile fields", async () => {
    const { client, request } = createClient(() => ({
      insert_profiles_one: { id: promoterProfile.id },
      insert_promoter_profiles_one: { profile_id: promoterProfile.id },
    }));

    await createAccountProfileStore(client)
      .saveProfile(promoterProfile);

    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0])
      .toContain("insert_promoter_profiles_one");
    expect(request.mock.calls[0][0]).not.toContain("update_columns: [event_history");
    expect(request.mock.calls[0][1]).toMatchObject({
      details: {
        event_history: [],
        typical_event_sizes: "50–150",
      },
    });

  });

  it("reports an incomplete combined profile save response", async () => {
    const { client } = createClient(() => ({
      insert_profiles_one: { id: bandProfile.id },
      insert_band_profiles_one: null,
    }));
    await expect(createAccountProfileStore(client).saveProfile(bandProfile))
      .rejects.toThrow("Hasura did not confirm the profile save.");
  });

  it("rejects a malformed combined profile save response", async () => {
    const { client } = createClient(() => "invalid response");
    await expect(createAccountProfileStore(client).saveProfile(bandProfile))
      .rejects.toThrow("Hasura did not confirm the profile save.");
  });

  it("does not confirm a profile save when the returned profile belongs to another account", async () => {
    const { client } = createClient(() => ({
      insert_profiles_one: { id: "another-account" },
      insert_band_profiles_one: { profile_id: bandProfile.id },
    }));
    await expect(createAccountProfileStore(client).saveProfile(bandProfile))
      .rejects.toThrow("Hasura did not confirm the profile save.");
  });

  it("rejects invalid profiles before sending a mutation", async () => {
    const { client, request } = createClient(() => ({}));
    const invalidProfile = {
      ...bandProfile,
      name: " ",
    };

    await expect(
      createAccountProfileStore(client)
        .saveProfile(invalidProfile),
    ).rejects.toThrow("Add a profile name.");
    expect(request).not.toHaveBeenCalled();
  });

  it("reports when a Hasura mutation returns no saved row", async () => {
    const { client, request } = createClient(() => ({
      insert_user_accounts_one: null,
    }));

    await expect(
      createAccountProfileStore(client)
        .provisionAccount(bandAccount),
    ).rejects.toThrow("Hasura did not save account.");
    expect(request).toHaveBeenCalledOnce();
  });

  it.each([
    ["profile", {
      insert_user_accounts_one: { id: bandAccount.id },
      insert_profiles_one: null,
      insert_band_profiles_one: { profile_id: bandAccount.id },
    }, "Hasura did not save profile."],
    ["role profile", {
      insert_user_accounts_one: { id: bandAccount.id },
      insert_profiles_one: { id: bandAccount.id },
      insert_band_profiles_one: null,
    }, "Hasura did not save role profile."],
    ["mismatched account", {
      insert_user_accounts_one: { id: "another-user" },
      insert_profiles_one: { id: bandAccount.id },
      insert_band_profiles_one: { profile_id: bandAccount.id },
    }, "Hasura did not save account."],
    ["mismatched profile", {
      insert_user_accounts_one: { id: bandAccount.id },
      insert_profiles_one: { id: "another-user" },
      insert_band_profiles_one: { profile_id: bandAccount.id },
    }, "Hasura did not save profile."],
    ["mismatched role profile", {
      insert_user_accounts_one: { id: bandAccount.id },
      insert_profiles_one: { id: bandAccount.id },
      insert_band_profiles_one: { profile_id: "another-user" },
    }, "Hasura did not save role profile."],
  ])("rejects incomplete or mismatched %s provisioning", async (_label, payload, message) => {
    const { client } = createClient(() => payload);
    await expect(
      createAccountProfileStore(client).provisionAccount(bandAccount),
    ).rejects.toThrow(message);
  });

  it("reports invalid account rows", async () => {
    const { client } = createClient(() => ({
      user_accounts_by_pk: {
        id: "id",
        name: "Name",
        email: "email@example.com",
        account_type: "artist",
      },
    }));

    await expect(
      createAccountProfileStore(client).getAccountById("id"),
    ).rejects.toThrow("Hasura returned an invalid account.");
  });
});
