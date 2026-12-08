import { createAccountProfileStore } from "../backend/hasura/accountProfileStore";
import { createEventBookingStore } from "../backend/hasura/eventBookingStore";
import { createHasuraClient } from "../backend/hasura/hasuraClient";
import type { Profile } from "../shared.types";
import { loadAccount } from "./account";
import type { AccountIdentity } from "./account";

type NativeBackendOptions = {
  endpoint: string;
  userId: string;
  getToken: (options: { template: "hasura" }) => Promise<string | null>;
  isSessionActive: () => boolean;
  fetcher?: typeof fetch;
};

function createNativeBackend({ endpoint, userId, getToken, isSessionActive, fetcher }: NativeBackendOptions) {
  const client = createHasuraClient({
    endpoint,
    fetcher,
    getAccessToken: async () => {
      if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
      const token = await getToken({ template: "hasura" });
      if (!isSessionActive()) throw new Error("Your session changed. Sign in again.");
      return token;
    },
  });
  const profiles = createAccountProfileStore(client);

  return {
    marketplace: createEventBookingStore(client),
    loadAccount(identity: AccountIdentity) {
      if (identity.id !== userId) throw new Error("Account does not match the signed-in user.");
      return loadAccount(client, endpoint, identity);
    },
    getOwnAccount: () => profiles.getAccountById(userId),
    getOwnProfile: () => profiles.getProfileById(userId),
    getProfileById: profiles.getProfileById,
    getAllProfiles: profiles.getAllProfiles,
    saveOwnProfile(profile: Profile) {
      if (profile.id !== userId) throw new Error("Profile does not match the signed-in user.");
      return profiles.saveProfile(profile);
    },
  };
}

export { createNativeBackend };
