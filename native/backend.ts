import { createAccountProfileStore } from "../backend/hasura/accountProfileStore";
import { createSharedEventHistoryStore } from "../backend/hasura/eventHistoryStore";
import { createEventBookingStore } from "../backend/hasura/eventBookingStore";
import { createHasuraClient } from "../backend/hasura/hasuraClient";
import { createSharedReviewStore } from "../backend/hasura/reviewStore";
import { createSharedTicketStore } from "../backend/hasura/ticketStore";
import type { Profile } from "../shared.types";
import { loadAccount } from "./account";
import type { AccountIdentity } from "./account";

type NativeBackendOptions = {
  endpoint: string;
  userId: string;
  getToken: (options?: { template: "hasura" }) => Promise<string | null>;
  isSessionActive: () => boolean;
  fetcher?: typeof fetch;
  testOnlySession?: boolean;
};

const TEST_ENDPOINT = "https://harmonise-test.hasura.app/v1/graphql";
const TEST_USERS = new Set([
  "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  "user_3NCHELukSMVhUMljqjxzWVcOUck",
  "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
]);

function createNativeBackend({
  endpoint, userId, getToken, isSessionActive, fetcher, testOnlySession = false,
}: NativeBackendOptions) {
  const client = createHasuraClient({
    endpoint,
    fetcher,
    getAccessToken: async () => {
      if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
      if (testOnlySession && (endpoint.trim() !== TEST_ENDPOINT || !TEST_USERS.has(userId))) {
        throw new Error("Controlled test mode requires the approved test endpoint and account.");
      }
      const token = testOnlySession ? await getToken() : await getToken({ template: "hasura" });
      if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
      return token;
    },
  });
  const profiles = createAccountProfileStore(client);
  const eventHistory = createSharedEventHistoryStore(client);
  const reviews = createSharedReviewStore(client);
  const tickets = createSharedTicketStore(client);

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
