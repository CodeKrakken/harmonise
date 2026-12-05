import { createBasicProfile } from "../components/profileStore/profileStore";
import { validateProfile } from "../../shared.functions";
import type {
  CompletedEvent,
  LocalAccount,
  MediaLink,
  Profile,
  SocialLink,
} from "../../shared.types";
import type { HasuraClient } from "./hasuraClient";

type AccountProfileStore = {
  provisionAccount: (account: LocalAccount) => Promise<LocalAccount>;
  getAccountById: (id: string) => Promise<LocalAccount | undefined>;
  getAllProfiles: () => Promise<Profile[]>;
  getProfileById: (id: string) => Promise<Profile | undefined>;
  saveProfile: (profile: Profile) => Promise<void>;
};

const ACCOUNT_BY_ID = `
  query AccountById($id: String!) {
    user_accounts_by_pk(id: $id) {
      id
      name
      email
      account_type
    }
  }
`;

const PROFILES = `
  query Profiles($where: profiles_bool_exp!) {
    profiles(
      where: $where
      order_by: {name: asc}
    ) {
      id
      account_type
      name
      location
      description
      genre
      profile_image
      contact_email
      contact_phone
      reputation_average
      review_count
      completed_events
      additional_info
      is_basic
      band_profile {
        website
        social_links
        media_links
        technical_details
      }
      promoter_profile {
        event_history
        typical_event_sizes
      }
      venue_profile {
        capacity
        address
        facilities
      }
    }
  }
`;

function isRecord(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
): string {
  const value = record[key];

  if (typeof value !== "string") {
    throw new Error("Hasura returned an invalid profile.");
  }

  return value;
}

function requiredNumber(
  record: Record<string, unknown>,
  key: string,
): number {
  const value = record[key];
  const numberValue =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : Number.NaN;

  if (!Number.isFinite(numberValue)) {
    throw new Error("Hasura returned an invalid profile.");
  }

  return numberValue;
}

function parseArray<T>(
  value: unknown,
  predicate: (item: unknown) => item is T,
): T[] {
  if (!Array.isArray(value) || !value.every(predicate)) {
    throw new Error("Hasura returned an invalid profile.");
  }

  return value;
}

function isCompletedEvent(
  value: unknown,
): value is CompletedEvent {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.name === "string" &&
    typeof value.date === "string"
  );
}

function isSocialLink(value: unknown): value is SocialLink {
  return (
    isRecord(value) &&
    typeof value.label === "string" &&
    typeof value.url === "string"
  );
}

function isMediaLink(value: unknown): value is MediaLink {
  return (
    isRecord(value) &&
    typeof value.label === "string" &&
    typeof value.url === "string"
  );
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function singleRelatedRow(
  row: Record<string, unknown>,
  key: string,
): Record<string, unknown> {
  const related = row[key];

  if (
    !Array.isArray(related) ||
    related.length !== 1 ||
    !isRecord(related[0])
  ) {
    throw new Error("Hasura returned an invalid profile.");
  }

  return related[0];
}

function fromGraphQLProfile(value: unknown): Profile {
  if (!isRecord(value)) {
    throw new Error("Hasura returned an invalid profile.");
  }

  const contactPhone = value.contact_phone;
  const isBasic = value.is_basic;
  const average = requiredNumber(value, "reputation_average");
  const reviewCount = requiredNumber(value, "review_count");

  if (
    (contactPhone !== null && typeof contactPhone !== "string") ||
    typeof isBasic !== "boolean" ||
    !Number.isInteger(reviewCount)
  ) {
    throw new Error("Hasura returned an invalid profile.");
  }

  const base = {
    id: requiredString(value, "id"),
    name: requiredString(value, "name"),
    location: requiredString(value, "location"),
    description: requiredString(value, "description"),
    genre: requiredString(value, "genre"),
    profileImage: requiredString(value, "profile_image"),
    contactEmail: requiredString(value, "contact_email"),
    ...(typeof contactPhone === "string"
      ? { contactPhone }
      : {}),
    reputation: { average, reviewCount },
    completedEvents: parseArray(
      value.completed_events,
      isCompletedEvent,
    ),
    additionalInfo: requiredString(value, "additional_info"),
    ...(isBasic ? { isBasic: true } : {}),
  };

  let profile: Profile;

  if (value.account_type === "band") {
    const details = singleRelatedRow(value, "band_profile");
    profile = {
      ...base,
      accountType: "band",
      website: requiredString(details, "website"),
      socialLinks: parseArray(
        details.social_links,
        isSocialLink,
      ),
      mediaLinks: parseArray(
        details.media_links,
        isMediaLink,
      ),
      technicalDetails: requiredString(
        details,
        "technical_details",
      ),
    };
  } else if (value.account_type === "promoter") {
    const details = singleRelatedRow(value, "promoter_profile");
    profile = {
      ...base,
      accountType: "promoter",
      eventHistory: parseArray(
        details.event_history,
        isCompletedEvent,
      ),
      typicalEventSizes: requiredString(
        details,
        "typical_event_sizes",
      ),
    };
  } else if (value.account_type === "venue") {
    const details = singleRelatedRow(value, "venue_profile");
    const capacity = requiredNumber(details, "capacity");

    if (!Number.isInteger(capacity)) {
      throw new Error("Hasura returned an invalid profile.");
    }

    profile = {
      ...base,
      accountType: "venue",
      capacity,
      address: requiredString(details, "address"),
      facilities: parseArray(details.facilities, isString),
    };
  } else {
    throw new Error("Hasura returned an invalid profile.");
  }

  if (validateProfile(profile).length > 0) {
    throw new Error("Hasura returned an invalid profile.");
  }

  return profile;
}

function fromGraphQLAccount(value: unknown): LocalAccount {
  if (
    !isRecord(value) ||
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    typeof value.email !== "string" ||
    (
      value.account_type !== "band" &&
      value.account_type !== "promoter" &&
      value.account_type !== "venue"
    )
  ) {
    throw new Error("Hasura returned an invalid account.");
  }

  return {
    id: value.id,
    name: value.name,
    email: value.email,
    accountType: value.account_type,
  };
}

function profileInput(profile: Profile) {
  return {
    id: profile.id,
    account_type: profile.accountType,
    name: profile.name,
    location: profile.location,
    description: profile.description,
    genre: profile.genre,
    profile_image: profile.profileImage,
    contact_email: profile.contactEmail,
    contact_phone: profile.contactPhone ?? null,
    additional_info: profile.additionalInfo,
    is_basic: profile.isBasic ?? false,
  };
}

function profileDetailsInput(profile: Profile) {
  if (profile.accountType === "band") {
    return {
      query: `
        mutation SaveBandProfile($object: band_profiles_insert_input!) {
          insert_band_profiles_one(
            object: $object
            on_conflict: {
              constraint: band_profiles_pkey
              update_columns: [
                website
                social_links
                media_links
                technical_details
              ]
            }
          ) { profile_id }
        }
      `,
      object: {
        profile_id: profile.id,
        website: profile.website,
        social_links: profile.socialLinks,
        media_links: profile.mediaLinks,
        technical_details: profile.technicalDetails,
      },
    };
  }

  if (profile.accountType === "promoter") {
    return {
      query: `
        mutation SavePromoterProfile($object: promoter_profiles_insert_input!) {
          insert_promoter_profiles_one(
            object: $object
            on_conflict: {
              constraint: promoter_profiles_pkey
              update_columns: [event_history, typical_event_sizes]
            }
          ) { profile_id }
        }
      `,
      object: {
        profile_id: profile.id,
        event_history: profile.eventHistory,
        typical_event_sizes: profile.typicalEventSizes,
      },
    };
  }

  return {
    query: `
      mutation SaveVenueProfile($object: venue_profiles_insert_input!) {
        insert_venue_profiles_one(
          object: $object
          on_conflict: {
            constraint: venue_profiles_pkey
            update_columns: [capacity, address, facilities]
          }
        ) { profile_id }
      }
    `,
    object: {
      profile_id: profile.id,
      capacity: profile.capacity,
      address: profile.address,
      facilities: profile.facilities,
    },
  };
}

async function requireMutationRow(
  client: HasuraClient,
  query: string,
  variables: Record<string, unknown>,
  operation: string,
  idField: string,
  id: string,
  resource: string,
): Promise<void> {
  const result = await client.request<unknown>(query, variables);

  if (
    !isRecord(result) ||
    !isRecord(result[operation]) ||
    result[operation][idField] !== id
  ) {
    throw new Error(`Hasura did not save ${resource}.`);
  }
}

function createAccountProfileStore(
  client: HasuraClient,
): AccountProfileStore {
  async function provisionAccount(
    account: LocalAccount,
  ): Promise<LocalAccount> {
    const existingAccount = await getAccountById(account.id);

    if (!existingAccount) {
      await requireMutationRow(client, `
        mutation ProvisionAccount($object: user_accounts_insert_input!) {
          insert_user_accounts_one(object: $object) {
            id
          }
        }
      `, {
        object: {
          email: account.email,
          name: account.name,
          account_type: account.accountType,
        },
      }, "insert_user_accounts_one", "id", account.id, "account");
    }

    const existingProfileResult = await client.request<unknown>(`
      query ProfileExists($id: String!) {
        profiles(where: { id: { _eq: $id } }) {
          id
        }
      }
    `, { id: account.id });

    const existingProfile =
      isRecord(existingProfileResult) &&
      Array.isArray(existingProfileResult.profiles) &&
      existingProfileResult.profiles.length > 0;
        if (!existingProfile) {
          await requireMutationRow(client, `
            mutation ProvisionProfile($object: profiles_insert_input!) {
              insert_profiles_one(object: $object) {
                id
              }
            }
          `, {
            object: {
              account_type: account.accountType,
              name: account.name,
              contact_email: account.email,
            },
          }, "insert_profiles_one", "id", account.id, "profile");
        }

    const details = profileDetailsInput(createBasicProfile(account));

    const operation = account.accountType === "band"
      ? "insert_band_profiles_one"
      : account.accountType === "promoter"
        ? "insert_promoter_profiles_one"
        : "insert_venue_profiles_one";

    await requireMutationRow(
      client,
      details.query,
      { object: details.object },
      operation,
      "profile_id",
      account.id,
      "role profile",
    );

    return account;
  }

  async function getAccountById(
    id: string,
  ): Promise<LocalAccount | undefined> {
    const result = await client.request<{
      user_accounts_by_pk: unknown;
    }>(ACCOUNT_BY_ID, { id });
    const account = result.user_accounts_by_pk;

    return account === null
      ? undefined
      : fromGraphQLAccount(account);
  }

  async function getProfiles(
    id?: string,
  ): Promise<Profile[]> {
    const result = await client.request<{
      profiles: unknown;
    }>(PROFILES, {
      where: id === undefined ? {} : { id: { _eq: id } },
    });

    if (!Array.isArray(result.profiles)) {
      throw new Error("Hasura returned invalid profiles.");
    }

    return result.profiles.map(fromGraphQLProfile);
  }

  async function getAllProfiles(): Promise<Profile[]> {
    return getProfiles();
  }

  async function getProfileById(
    id: string,
  ): Promise<Profile | undefined> {
    return (await getProfiles(id))[0];
  }

  async function saveProfile(profile: Profile): Promise<void> {
    const errors = validateProfile(profile);

    if (errors.length > 0) {
      throw new Error(errors[0]);
    }

    await requireMutationRow(client, `
      mutation SaveProfile($object: profiles_insert_input!) {
        insert_profiles_one(
          object: $object
          on_conflict: {
            constraint: profiles_pkey
            update_columns: [
              name
              location
              description
              genre
              profile_image
              contact_email
              contact_phone
              additional_info
              is_basic
            ]
          }
        ) { id }
      }
    `, {
      object: profileInput(profile),
    }, "insert_profiles_one", "id", profile.id, "profile");

    const details = profileDetailsInput(profile);
    const operation = profile.accountType === "band"
      ? "insert_band_profiles_one"
      : profile.accountType === "promoter"
        ? "insert_promoter_profiles_one"
        : "insert_venue_profiles_one";
    await requireMutationRow(client, details.query, {
      object: details.object,
    }, operation, "profile_id", profile.id, "role profile");
  }

  return {
    provisionAccount,
    getAccountById,
    getAllProfiles,
    getProfileById,
    saveProfile,
  };
}

export { createAccountProfileStore };
export type { AccountProfileStore };
