import { CryptoDigestAlgorithm, digestStringAsync } from "expo-crypto";
import { createAccountProfileStore } from "../backend/hasura/accountProfileStore";
import { createSharedEventHistoryStore } from "../backend/hasura/eventHistoryStore";
import { createEventBookingStore } from "../backend/hasura/eventBookingStore";
import { createHasuraClient } from "../backend/hasura/hasuraClient";
import { createSharedReviewStore } from "../backend/hasura/reviewStore";
import { createSharedTicketStore } from "../backend/hasura/ticketStore";
import type { Profile } from "../shared.types";
import { loadAccount } from "./account";
import type { AccountIdentity } from "./account";
import { assertControlledTestMode } from "./controlledTestMode";

type NativeBackendOptions = {
  endpoint: string;
  userId: string;
  getToken: (options?: { template: "hasura" }) => Promise<string | null>;
  isSessionActive: () => boolean;
  fetcher?: typeof fetch;
  testOnlySession?: boolean;
  getApprovedSession?: () => Promise<string | null>;
};

function createNativeBackend({
  endpoint, userId, getToken, isSessionActive, fetcher, testOnlySession = false, getApprovedSession,
}: NativeBackendOptions) {
  const client = createHasuraClient({
    endpoint,
    fetcher,
    getAccessToken: async () => {
      if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
      assertControlledTestMode(testOnlySession, endpoint, userId);
      const approved = testOnlySession ? await getApprovedSession?.() : undefined;
      if (testOnlySession && !approved) throw new Error("The controlled app session is not enrolled.");
      const token = testOnlySession ? await getToken() : await getToken({ template: "hasura" });
      if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
      if (testOnlySession) {
        let sessionId: unknown;
        try {
          const parts = token?.split(".");
          if (!parts || parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1])) throw new Error();
          const encoded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
          const payload = JSON.parse(atob(encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=")));
          sessionId = payload.sid;
        } catch {
          throw new Error("The controlled app session token is invalid.");
        }
        if (sessionId !== approved || await getApprovedSession?.() !== approved) {
          throw new Error("The controlled app session changed.");
        }
      }
      return token;
    },
  });
  const profiles = createAccountProfileStore(client);
  const eventHistory = createSharedEventHistoryStore(client);
  const reviews = createSharedReviewStore(client, { testOnly: testOnlySession });
  const tickets = createSharedTicketStore(client, { testOnly: testOnlySession });

  function requireOwnProfile(profileId: string): void {
    if (profileId !== userId) throw new Error("Dashboard profile does not match the signed-in user.");
  }

  return {
    marketplace: createEventBookingStore(client, { testOnly: testOnlySession }),
    dashboard: {
      async getEventHistory(profileId: string) {
        requireOwnProfile(profileId);
        return eventHistory.getForProfile(profileId);
      },
      async getReviews(profileId: string) {
        requireOwnProfile(profileId);
        return reviews.getForProfile(profileId);
      },
      async getReputation(profileId: string) {
        requireOwnProfile(profileId);
        return reviews.getReputationFor(profileId);
      },
      getTicketInventory: tickets.getInventory,
    },
    ticketing: {
      getRecoveryScope: () => digestStringAsync(CryptoDigestAlgorithm.SHA256, endpoint.trim()),
      getInventory: tickets.getInventory,
      getReservations: tickets.getReservations,
      getGrants: tickets.getGrants,
      setAccess: tickets.setAccess,
      createType: tickets.createType,
      reserve: tickets.reserve,
    },
    reviews: {
      async getByReviewer(reviewerId: string) {
        requireOwnProfile(reviewerId);
        return reviews.getByReviewer(reviewerId);
      },
      getForProfile: reviews.getForProfile,
      getReputationFor: reviews.getReputationFor,
      submit: reviews.submit,
      submitVenueReview: reviews.submitVenueReview,
    },
    loadAccount(identity: AccountIdentity) {
      if (identity.id !== userId) throw new Error("Account does not match the signed-in user.");
      if (testOnlySession) {
        return profiles.getAccountById(userId).then((account) => {
          if (!account) throw new Error("The approved test account does not exist.");
          return account;
        });
      }
      return loadAccount(client, endpoint, identity);
    },
    getOwnAccount: () => profiles.getAccountById(userId),
    getOwnProfile: () => profiles.getProfileById(userId),
    getProfileById: profiles.getProfileById,
    getAllProfiles: profiles.getAllProfiles,
    saveOwnProfile(profile: Profile) {
      if (testOnlySession) throw new Error("Profile changes are disabled in controlled test mode.");
      if (profile.id !== userId) throw new Error("Profile does not match the signed-in user.");
      return profiles.saveProfile(profile);
    },
  };
}

export { createNativeBackend };
