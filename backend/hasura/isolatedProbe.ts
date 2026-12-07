import { isolatedEndpoint } from "./isolatedTestGuard";

type IsolationFixtures = {
  firstId: string | undefined;
  secondId: string | undefined;
  firstToken: string | undefined;
  secondToken: string | undefined;
  unrelatedToken: string | undefined;
};

type AccountProfileIsolationFixtures = {
  firstId: string;
  secondId: string;
  firstToken: string;
  secondToken: string;
  firstProfileDescription: string;
  secondProfileDescription: string;
};

type PublicProfileRow = {
  id: string;
  account_type: string;
  name: string;
  description: string;
  contact_email: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validRows(
  value: unknown,
  ids: readonly string[],
): value is PublicProfileRow[] {
  if (!Array.isArray(value) || value.length !== ids.length) {
    return false;
  }

  const foundIds = new Set<string>();
  for (const row of value) {
    if (
      !isRecord(row) ||
      typeof row.id !== "string" ||
      !ids.includes(row.id) ||
      typeof row.account_type !== "string" ||
      typeof row.name !== "string" ||
      typeof row.description !== "string" ||
      typeof row.contact_email !== "string"
    ) {
      return false;
    }
    foundIds.add(row.id);
  }

  return foundIds.size === ids.length;
}

async function checkIsolatedAccountProfileIsolation(
  confirmation: string | undefined,
  endpoint: string | undefined,
  fixtures: AccountProfileIsolationFixtures,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const url = isolatedEndpoint(confirmation, endpoint);
  const {
    firstId,
    secondId,
    firstToken,
    secondToken,
    firstProfileDescription,
    secondProfileDescription,
  } = fixtures;
  if (!firstId.trim() || !secondId.trim() || firstId === secondId) {
    throw new Error("Two distinct isolated account IDs are required.");
  }
  if (!firstToken.trim() || !secondToken.trim() || firstToken === secondToken) {
    throw new Error("Two distinct isolated account tokens are required.");
  }
  if (!firstProfileDescription.trim() || !secondProfileDescription.trim()) {
    throw new Error("Isolated profile fixture descriptions are required.");
  }

  async function request(
    query: string,
    variables: Record<string, unknown>,
    token?: string,
  ): Promise<unknown> {
    const response = await fetcher(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token ? {
          authorization: `Bearer ${token}`,
          "x-hasura-role": "user",
        } : {}),
      },
      body: JSON.stringify({ query, variables }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Isolated GraphQL request failed (${response.status}).`);
    }
    try {
      return await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error("Isolated GraphQL returned invalid JSON.");
    }
  }

  const ids = [firstId, secondId];
  const anonymousAccounts = await request(
    `query AnonymousAccountAccess($ids: [String!]!) {
      user_accounts(where: {id: {_in: $ids}}) { id email }
    }`,
    { ids },
  );
  if (
    !isRecord(anonymousAccounts) ||
    !Array.isArray(anonymousAccounts.errors) ||
    anonymousAccounts.errors.length === 0 ||
    !anonymousAccounts.errors.some((entry) =>
      isRecord(entry) &&
      typeof entry.message === "string" &&
      entry.message.includes("user_accounts"),
    )
  ) {
    throw new Error("Anonymous access to private account data was not denied.");
  }

  const publicProfiles = await request(
    `query PublicProfileAccess($ids: [String!]!) {
      profiles(where: {id: {_in: $ids}}) {
        id account_type name description contact_email
      }
    }`,
    { ids },
  );
  if (
    !isRecord(publicProfiles) ||
    ("errors" in publicProfiles) ||
    !isRecord(publicProfiles.data) ||
    !validRows(publicProfiles.data.profiles, ids) ||
    publicProfiles.data.profiles.some((profile) =>
      profile.id === firstId
        ? profile.description !== firstProfileDescription
        : profile.description !== secondProfileDescription,
    )
  ) {
    throw new Error("Anonymous public profile access did not match the expected contract.");
  }

  for (const [id, token, otherId] of [
    [firstId, firstToken, secondId],
    [secondId, secondToken, firstId],
  ] as const) {
    const privateData = await request(
      `query PrivateAccountIsolation($ids: [String!]!) {
        user_accounts(where: {id: {_in: $ids}}) { id email }
        profiles(where: {id: {_in: $ids}}) {
          id account_type name description contact_email
        }
      }`,
      { ids },
      token,
    );
    if (
      !isRecord(privateData) ||
      ("errors" in privateData) ||
      !isRecord(privateData.data) ||
      !Array.isArray(privateData.data.user_accounts) ||
      privateData.data.user_accounts.length !== 1 ||
      !isRecord(privateData.data.user_accounts[0]) ||
      privateData.data.user_accounts[0].id !== id ||
      typeof privateData.data.user_accounts[0].email !== "string" ||
      !validRows(privateData.data.profiles, ids)
    ) {
      throw new Error("Authenticated account data isolation did not match the expected contract.");
    }

    const description = otherId === firstId
      ? firstProfileDescription
      : secondProfileDescription;
    const attemptedUpdate = await request(
      `mutation CrossOwnerProfileUpdate($id: String!, $description: String!) {
        update_profiles(
          where: {id: {_eq: $id}}
          _set: {description: $description}
        ) { affected_rows }
      }`,
      { id: otherId, description },
      token,
    );
    if (
      !isRecord(attemptedUpdate) ||
      ("errors" in attemptedUpdate) ||
      !isRecord(attemptedUpdate.data) ||
      !isRecord(attemptedUpdate.data.update_profiles) ||
      attemptedUpdate.data.update_profiles.affected_rows !== 0
    ) {
      throw new Error("A cross-owner profile update was not blocked.");
    }
  }
}

async function checkIsolatedPermissions(
  confirmation: string | undefined,
  endpoint: string | undefined,
  token: string | undefined,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const url = isolatedEndpoint(confirmation, endpoint);
  if (!token?.trim()) throw new Error("An isolated test-user token is required.");
  const body = JSON.stringify({ query: "query { ticket_reservations(limit: 1) { id } }" });
  async function request(headers: Record<string, string>): Promise<unknown> {
    const response = await fetcher(url, {
      method: "POST", headers: { "content-type": "application/json", ...headers },
      body, redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Isolated GraphQL request failed (${response.status}).`);
    return response.json();
  }
  const anonymous: unknown = await request({});
  if (typeof anonymous !== "object" || anonymous === null || !("errors" in anonymous) ||
    !Array.isArray(anonymous.errors) || anonymous.errors.length !== 1) {
    throw new Error("Anonymous reservation reads were not denied as expected.");
  }
  const error: unknown = anonymous.errors[0];
  if (typeof error !== "object" || error === null || !("message" in error) ||
    typeof error.message !== "string" || !error.message.includes("ticket_reservations") ||
    !("extensions" in error) || typeof error.extensions !== "object" || error.extensions === null ||
    !("code" in error.extensions) || error.extensions.code !== "validation-failed") {
    throw new Error("Anonymous denial did not match the expected schema restriction.");
  }
  const authenticated: unknown = await request({
    authorization: `Bearer ${token}`, "x-hasura-role": "user",
  });
  if (typeof authenticated !== "object" || authenticated === null || !("data" in authenticated) ||
    typeof authenticated.data !== "object" || authenticated.data === null ||
    !("ticket_reservations" in authenticated.data) || !Array.isArray(authenticated.data.ticket_reservations) ||
    ("errors" in authenticated && authenticated.errors !== undefined)) {
    throw new Error("Authenticated reservation access did not match the expected contract.");
  }
}

async function checkIsolatedReservationIsolation(
  confirmation: string | undefined,
  endpoint: string | undefined,
  fixtures: IsolationFixtures,
  fetcher: typeof fetch = fetch,
): Promise<void> {
  const url = isolatedEndpoint(confirmation, endpoint);
  const { firstId, secondId, firstToken, secondToken, unrelatedToken } = fixtures;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!firstId || !secondId || !uuid.test(firstId) || !uuid.test(secondId)) {
    throw new Error("Two valid isolated reservation IDs are required.");
  }
  if (firstId.toLowerCase() === secondId.toLowerCase()) {
    throw new Error("The isolated reservation IDs must be distinct.");
  }
  if (!firstToken?.trim() || !secondToken?.trim() || !unrelatedToken?.trim()) {
    throw new Error("Three isolated test-user tokens are required.");
  }
  if (new Set([firstToken.trim(), secondToken.trim(), unrelatedToken.trim()]).size !== 3) {
    throw new Error("The isolated test-user tokens must be distinct.");
  }

  const body = JSON.stringify({
    query: "query RowIsolation($ids: [uuid!]!) { ticket_reservations(where: {id: {_in: $ids}}) { id attendee_name attendee_email } }",
    variables: { ids: [firstId, secondId] },
  });
  for (const [token, expected] of [[firstToken, firstId], [secondToken, secondId], [unrelatedToken, undefined]] as const) {
    const response = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-hasura-role": "user" },
      body, redirect: "error", signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`Isolated GraphQL request failed (${response.status}).`);
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      throw new Error("Isolated GraphQL returned invalid JSON.");
    }
    if (!isRecord(payload) || ("errors" in payload && payload.errors !== undefined) ||
      !isRecord(payload.data) || !Array.isArray(payload.data.ticket_reservations)) {
      throw new Error("Isolated reservation row isolation did not match the expected contract.");
    }
    const rows: unknown[] = payload.data.ticket_reservations;
    if (expected === undefined ? rows.length !== 0 :
      rows.length !== 1 || !isRecord(rows[0]) || typeof rows[0].id !== "string" ||
      rows[0].id.toLowerCase() !== expected.toLowerCase() ||
      typeof rows[0].attendee_name !== "string" || typeof rows[0].attendee_email !== "string") {
      throw new Error("Isolated reservation row isolation did not match the expected contract.");
    }
  }
}

export {
  checkIsolatedAccountProfileIsolation,
  checkIsolatedPermissions,
  checkIsolatedReservationIsolation,
};
