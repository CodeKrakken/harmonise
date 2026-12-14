// @vitest-environment node
import { it } from "vitest";

import { createAccountProfileStore } from "./accountProfileStore";
import { createHasuraClient } from "./hasuraClient";
import { isolatedEndpoint, refuseUnpreparedLiveTests } from "./isolatedTestGuard";
import { checkIsolatedAccountProfileIsolation } from "./isolatedProbe";
import type { LocalAccount, Profile } from "../../shared.types";

if (process.env.HARMONISE_ISOLATED_PROFILE_CONFIRMATION === "YES_DISPOSABLE_PROFILES_ONLY") {
  refuseUnpreparedLiveTests();
}

type TestIdentity = {
  account: LocalAccount;
  token: string | undefined;
};

function updatedProfile(profile: Profile): Profile {
  const common = {
    location: "Isolated test location",
    description: "Isolated profile edit",
  };
  if (profile.accountType === "band") {
    return {
      ...profile,
      ...common,
      socialLinks: [{ label: "Test", url: "https://example.test/band" }],
    };
  }
  if (profile.accountType === "promoter") {
    return { ...profile, ...common, typicalEventSizes: "Test capacity" };
  }
  return { ...profile, ...common, capacity: 42 };
}

it.runIf(
  process.env.HARMONISE_ISOLATED_PROFILE_CONFIRMATION ===
    "YES_DISPOSABLE_PROFILES_ONLY",
)(
  "provisions and edits all account types and verifies isolated profile permissions",
  async () => {
    refuseUnpreparedLiveTests();
    const confirmation = process.env.HARMONISE_ISOLATED_CONFIRMATION;
    const endpoint = isolatedEndpoint(
      confirmation,
      process.env.HARMONISE_ISOLATED_ENDPOINT,
    );
    const identities: TestIdentity[] = [
      {
        account: {
          id: process.env.HARMONISE_ISOLATED_BAND_USER_ID ?? "",
          username: "Isolated band",
          email: "band@example.test",
          accountType: "band",
        },
        token: process.env.HARMONISE_ISOLATED_BAND_USER_JWT,
      },
      {
        account: {
          id: process.env.HARMONISE_ISOLATED_PROMOTER_USER_ID ?? "",
          username: "Isolated promoter",
          email: "promoter@example.test",
          accountType: "promoter",
        },
        token: process.env.HARMONISE_ISOLATED_PROMOTER_USER_JWT,
      },
      {
        account: {
          id: process.env.HARMONISE_ISOLATED_VENUE_USER_ID ?? "",
          username: "Isolated venue",
          email: "venue@example.test",
          accountType: "venue",
        },
        token: process.env.HARMONISE_ISOLATED_VENUE_USER_JWT,
      },
    ];
    if (
      identities.some(({ account, token }) => !account.id.trim() || !token?.trim()) ||
      new Set(identities.map(({ account }) => account.id)).size !== identities.length ||
      new Set(identities.map(({ token }) => token)).size !== identities.length
    ) {
      throw new Error("Three distinct isolated Clerk test identities and tokens are required.");
    }

    const stores = identities.map(({ token }) =>
      createAccountProfileStore(createHasuraClient({
        endpoint,
        getAccessToken: async () => token ?? null,
      })),
    );

    for (const [index, identity] of identities.entries()) {
      const store = stores[index];
      await store.provisionAccount(identity.account);
      const account = await store.getAccountById(identity.account.id);
      if (!account || account.accountType !== identity.account.accountType) {
        throw new Error("Hasura did not persist the expected isolated account.");
      }

      const profile = await store.getProfileById(identity.account.id);
      if (!profile || profile.accountType !== identity.account.accountType) {
        throw new Error("Hasura did not persist the expected role profile.");
      }
      await store.saveProfile(updatedProfile(profile));
      const saved = await store.getProfileById(identity.account.id);
      if (
        !saved ||
        saved.location !== "Isolated test location" ||
        saved.description !== "Isolated profile edit"
      ) {
        throw new Error("Hasura did not persist the isolated profile edit.");
      }
      if (
        (saved.accountType === "band" &&
          !saved.socialLinks.some((link) => link.url === "https://example.test/band")) ||
        (saved.accountType === "promoter" &&
          saved.typicalEventSizes !== "Test capacity") ||
        (saved.accountType === "venue" && saved.capacity !== 42)
      ) {
        throw new Error("Hasura did not persist the role-specific profile edit.");
      }
    }

    const first = identities[0].account;
    const second = identities[1].account;
    if (!first.id || !second.id) {
      throw new Error("Isolated profile fixture IDs are required.");
    }
    await checkIsolatedAccountProfileIsolation(
      confirmation,
      endpoint,
      {
        firstId: first.id,
        secondId: second.id,
        firstToken: identities[0].token ?? "",
        secondToken: identities[1].token ?? "",
        firstProfileDescription: "Isolated profile edit",
        secondProfileDescription: "Isolated profile edit",
      },
    );

    const anonymousStore = createAccountProfileStore(createHasuraClient({
      endpoint,
      getAccessToken: async () => null,
      allowAnonymous: true,
    }));
    const publicProfiles = await anonymousStore.getAllProfiles();
    for (const { account } of identities) {
      if (!publicProfiles.some((profile) =>
        profile.id === account.id &&
        profile.accountType === account.accountType &&
        profile.description === "Isolated profile edit",
      )) {
        throw new Error("An edited role profile was not publicly readable.");
      }
    }
  },
  60_000,
);
