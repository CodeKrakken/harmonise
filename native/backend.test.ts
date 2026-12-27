import { describe, expect, it, vi } from "vitest";
import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import { createNativeBackend } from "./backend";

vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_algorithm: string, value: string) => `digest:${value}`,
}));

const identity = {
  id: "user-1",
  email: "artist@example.com",
  firstName: "Artist",
  metadata: { username: "Artist", accountType: "band" },
};

const account = {
  id: "user-1",
  username: "Artist",
  email: "artist@example.com",
  accountType: "band" as const,
};

function response(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status });
}

const controlledSession = "sess_test";
const controlledToken = `header.${Buffer.from(JSON.stringify({ sid: controlledSession })).toString("base64url")}.signature`;
const approvedSession = async () => controlledSession;

describe("native authenticated backend", () => {
  it("scopes reservation recovery to the configured backend", async () => {
    const make = (endpoint: string) => createNativeBackend({
      endpoint, userId: identity.id, getToken: async () => "token", isSessionActive: () => true,
    });
    expect(await make("https://first.example/v1/graphql").ticketing.getRecoveryScope())
      .not.toBe(await make("https://second.example/v1/graphql").ticketing.getRecoveryScope());
  });

  it("uses a fresh Clerk token for each marketplace request", async () => {
    const getToken = vi.fn()
      .mockResolvedValueOnce("first-token")
      .mockResolvedValueOnce("second-token");
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string } = JSON.parse(String(init?.body));
      expect(request.query).toContain("query BookingEvents");
      return response({ data: { events: [] } });
    });
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken, isSessionActive: () => true, fetcher,
    });

    await backend.marketplace.getEvents();
    await backend.marketplace.getEvents();
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenCalledWith({ template: "hasura" });
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).get("authorization"))
      .toBe("Bearer first-token");
    expect(new Headers(fetcher.mock.calls[1][1]?.headers).get("authorization"))
      .toBe("Bearer second-token");
  });

  it("uses the existing Hasura stores for authenticated dashboard summaries", async () => {
    const getToken = vi.fn().mockResolvedValue("dashboard-token");
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string; variables: Record<string, unknown> } =
        JSON.parse(String(init?.body));
      if (request.query.includes("CompletedEventHistory")) {
        expect(request.variables.profileId).toBe(identity.id);
        return response({ data: { completed_event_history: [] } });
      }
      if (request.query.includes("ProfileReviews")) {
        expect(request.variables.profileId).toBe(identity.id);
        return response({ data: { reviews: [] } });
      }
      if (request.query.includes("ReviewReputation")) {
        expect(request.variables.profileId).toBe(identity.id);
        return response({ data: { review_reputation: [] } });
      }
      expect(request.query).toContain("query TicketInventory");
      expect(request.variables.eventId).toBe("event-1");
      return response({ data: { ticket_types: [], ticket_availability: [] } });
    });
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken, isSessionActive: () => true, fetcher,
    });

    await expect(backend.dashboard.getEventHistory(identity.id)).resolves.toEqual([]);
    await expect(backend.dashboard.getReviews(identity.id)).resolves.toEqual([]);
    await expect(backend.dashboard.getReputation(identity.id)).resolves.toEqual({
      average: 0, reviewCount: 0,
    });
    await expect(backend.dashboard.getTicketInventory("event-1")).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(getToken).toHaveBeenCalledTimes(4);
    expect(getToken).toHaveBeenCalledWith({ template: "hasura" });
  });

  it("exposes authenticated ticket and review operations from the existing Hasura stores", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string; variables: Record<string, unknown> } =
        JSON.parse(String(init?.body));
      if (request.query.includes("TicketInventory")) {
        return response({ data: { ticket_types: [], ticket_availability: [] } });
      }
      if (request.query.includes("TicketingGrants")) return response({ data: { ticketing_grants: [] } });
      if (request.query.includes("ProfileReviews")) return response({ data: { reviews: [] } });
      if (request.query.includes("ReviewReputation")) return response({ data: { review_reputation: [] } });
      if (request.query.includes("SubmittedReviews")) return response({ data: { reviews: [] } });
      if (request.query.includes("submit_review")) return response({ data: { submit_review: [{ id: "review" }] } });
      if (request.query.includes("create_ticket_type")) {
        return response({ data: { create_ticket_type: [{ id: "type" }] } });
      }
      if (request.query.includes("reserve_tickets")) {
        return response({ data: { reserve_tickets: [{ id: "reservation" }] } });
      }
      throw new Error("Unexpected native backend operation.");
    });
    const getToken = vi.fn().mockResolvedValue("ticket-review-token");
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken, isSessionActive: () => true, fetcher,
    });

    await expect(backend.ticketing.getInventory("event")).resolves.toEqual([]);
    await expect(backend.ticketing.getGrants("event")).resolves.toEqual([]);
    await backend.ticketing.createType("type", "event", "General", 1200, 10);
    await backend.ticketing.reserve("reservation", "type", 1, "Alice", "alice@example.test");
    await expect(backend.reviews.getByReviewer(identity.id)).resolves.toEqual([]);
    await expect(backend.reviews.getForProfile(identity.id)).resolves.toEqual([]);
    await expect(backend.reviews.getReputationFor(identity.id)).resolves.toEqual({ average: 0, reviewCount: 0 });
    await backend.reviews.submit("booking", "promoter", {
      reliability: 5, communication: 5, professionalism: 5,
      paymentReliability: 5, organisation: 5, fairness: 5,
    }, "Good event.");
    await expect(backend.reviews.getByReviewer("another-user"))
      .rejects.toThrow("Dashboard profile does not match the signed-in user.");
    expect(fetcher).toHaveBeenCalledTimes(8);
    expect(getToken).toHaveBeenCalledTimes(8);
    expect(fetcher.mock.calls.every(([, init]) =>
      new Headers(init?.headers).get("authorization") === "Bearer ticket-review-token")).toBe(true);
  });

  it("does not allow dashboard profile reads for another account", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => "token", isSessionActive: () => true, fetcher,
    });

    await expect(backend.dashboard.getEventHistory("other-user"))
      .rejects.toThrow("Dashboard profile does not match the signed-in user.");
    await expect(backend.dashboard.getReviews("other-user"))
      .rejects.toThrow("Dashboard profile does not match the signed-in user.");
    await expect(backend.dashboard.getReputation("other-user"))
      .rejects.toThrow("Dashboard profile does not match the signed-in user.");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("uses the signed session and protected mutation in controlled test mode", async () => {
    const userId = "user_3NCHELukSMVhUMljqjxzWVcOUck";
    const eventId = "11111111-1111-4111-8111-111111111111";
    const getToken = vi.fn().mockResolvedValue(controlledToken);
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string } = JSON.parse(String(init?.body));
      expect(request.query).toContain("$args: test_cancel_event_args!");
      expect(request.query).toContain("cancel_event: test_cancel_event(args: $args)");
      expect(new Headers(init?.headers).get("authorization")).toBe(`Bearer ${controlledToken}`);
      return response({ data: { cancel_event: [{ id: eventId }] } });
    });
    const backend = createNativeBackend({
      endpoint: "https://harmonise-test.hasura.app/v1/graphql", userId, getToken,
      isSessionActive: () => true, fetcher, testOnlySession: true, getApprovedSession: approvedSession,
    });

    await backend.marketplace.cancel(eventId);
    expect(getToken).toHaveBeenCalledWith();
  });

  it("routes controlled ticket and review writes through provenance wrappers and blocks untracked grants", async () => {
    const getToken = vi.fn().mockResolvedValue(controlledToken);
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string } = JSON.parse(String(init?.body));
      if (request.query.includes("test_create_ticket_type")) {
        expect(request.query).toContain("create_ticket_type: test_create_ticket_type");
        return response({ data: { create_ticket_type: [{ id: "type" }] } });
      }
      if (request.query.includes("test_reserve_tickets")) {
        expect(request.query).toContain("reserve_tickets: test_reserve_tickets");
        return response({ data: { reserve_tickets: [{ id: "reservation" }] } });
      }
      if (request.query.includes("test_submit_venue_review")) {
        expect(request.query).toContain("submit_venue_review: test_submit_venue_review");
        return response({ data: { submit_venue_review: [{ id: "review" }] } });
      }
      if (request.query.includes("test_submit_review")) {
        expect(request.query).toContain("submit_review: test_submit_review");
        return response({ data: { submit_review: [{ id: "review" }] } });
      }
      throw new Error("Unexpected controlled operation.");
    });
    const backend = createNativeBackend({
      endpoint: "https://harmonise-test.hasura.app/v1/graphql",
      userId: "user_3NCHELukSMVhUMljqjxzWVcOUck",
      getToken, isSessionActive: () => true, fetcher, testOnlySession: true, getApprovedSession: approvedSession,
    });
    const ratings = { reliability: 5, communication: 5, professionalism: 5,
      paymentReliability: 5, organisation: 5, fairness: 5 };
    await backend.ticketing.createType("type", "event", "General", 1200, 10);
    await backend.ticketing.reserve("reservation", "type", 1, "Alice", "alice@example.test");
    await backend.reviews.submit("booking", "band", ratings, "Good");
    await backend.reviews.submitVenueReview("event", "venue", ratings, "Good");
    await expect(backend.ticketing.setAccess("event", "band", true))
      .rejects.toThrow("not supported in controlled test mode");
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(getToken).toHaveBeenCalledTimes(4);
    expect(getToken).toHaveBeenCalledWith();
  });

  it.each([
    ["https://example.test/v1/graphql", "user_3NCHELukSMVhUMljqjxzWVcOUck"],
    ["https://harmonise-test.hasura.app/v1/graphql", "user_other"],
  ])("rejects controlled test mode for an unapproved endpoint or account", async (endpoint, userId) => {
    const getToken = vi.fn();
    const fetcher = vi.fn<typeof fetch>();
    const backend = createNativeBackend({
      endpoint, userId, getToken, fetcher, testOnlySession: true, isSessionActive: () => true,
    });
    await expect(backend.marketplace.getEvents()).rejects.toThrow("approved test endpoint and account");
    expect(getToken).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never provisions accounts or updates profiles in controlled test mode", async () => {
    const userId = "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd";
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ data: { user_accounts_by_pk: null } }));
    const backend = createNativeBackend({
      endpoint: "https://harmonise-test.hasura.app/v1/graphql", userId,
      getToken: async () => controlledToken, getApprovedSession: approvedSession,
      isSessionActive: () => true, fetcher, testOnlySession: true,
    });
    await expect(backend.loadAccount({ ...identity, id: userId }))
      .rejects.toThrow("approved test account does not exist");
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(() => backend.saveOwnProfile(createBasicProfile({ ...account, id: userId })))
      .toThrow("Profile changes are disabled");
  });

  it("returns an existing approved account in controlled test mode", async () => {
    const userId = "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd";
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({ data: {
      user_accounts_by_pk: {
        id: userId, name: "Existing Band", email: "band@example.com", account_type: "band",
      },
    } }));
    const backend = createNativeBackend({
      endpoint: "https://harmonise-test.hasura.app/v1/graphql", userId,
      getToken: async () => controlledToken, getApprovedSession: approvedSession, isSessionActive: () => true,
      fetcher, testOnlySession: true,
    });

    await expect(backend.loadAccount({ ...identity, id: userId }))
      .resolves.toEqual({
        id: userId, username: "Existing Band", email: "band@example.com", accountType: "band",
      });
  });

  it("blocks controlled requests when the app session is unlocked or changes", async () => {
    const fetcher = vi.fn<typeof fetch>();
    const getApprovedSession = vi.fn().mockResolvedValueOnce(null)
      .mockResolvedValueOnce("sess_other")
      .mockResolvedValueOnce(controlledSession)
      .mockResolvedValueOnce(null);
    const backend = createNativeBackend({
      endpoint: "https://harmonise-test.hasura.app/v1/graphql",
      userId: "user_3NCHELukSMVhUMljqjxzWVcOUck",
      getToken: async () => controlledToken, getApprovedSession,
      isSessionActive: () => true, fetcher, testOnlySession: true,
    });
    await expect(backend.marketplace.getEvents()).rejects.toThrow("not enrolled");
    await expect(backend.marketplace.getEvents()).rejects.toThrow("session changed");
    await expect(backend.marketplace.getEvents()).rejects.toThrow("session changed");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects marketplace requests when the session is unavailable or Hasura fails", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValue(response({ errors: [{ message: "permission denied" }] }));
    let active = true;
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => "token", isSessionActive: () => active, fetcher,
    });

    await expect(backend.marketplace.getEvents()).rejects.toThrow("permission denied");
    active = false;
    await expect(backend.marketplace.getEvents()).rejects.toThrow("Your session changed.");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("loads the current account and reads and saves its profile using fresh Clerk tokens", async () => {
    const getToken = vi.fn().mockResolvedValue("session-token");
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string; variables: Record<string, unknown> } = JSON.parse(String(init?.body));
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer session-token");
      if (request.query.includes("AccountById")) {
        expect(request.variables.id).toBe(identity.id);
        return response({ data: { user_accounts_by_pk: {
          id: identity.id, name: "Artist", email: identity.email, account_type: "band",
        } } });
      }
      if (request.query.includes("query Profiles")) {
        expect(request.variables.where).toEqual({ id: { _eq: identity.id } });
        return response({ data: { profiles: [{
          id: identity.id, name: "Artist", account_type: "band", location: "", description: "",
          genre: "", profile_image: "", contact_email: identity.email, contact_phone: null,
          reputation_average: 0, review_count: 0, completed_events: [], additional_info: "",
          is_basic: true,
          band_profile: [{ website: "", social_links: [], media_links: [], technical_details: "" }],
        }] } });
      }
      expect(request.query).toContain("mutation SaveProfile");
      expect(request.variables.profile).toMatchObject({ name: "Artist", account_type: "band" });
      return response({ data: {
        insert_profiles_one: { id: identity.id },
        insert_band_profiles_one: { profile_id: identity.id },
      } });
    });
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id, getToken,
      isSessionActive: () => true, fetcher,
    });

    await expect(backend.loadAccount(identity)).resolves.toEqual(account);
    const profile = await backend.getOwnProfile();
    expect(profile).toMatchObject({ id: identity.id, accountType: "band" });
    if (!profile) throw new Error("Profile missing.");
    await backend.saveOwnProfile(profile);
    expect(getToken).toHaveBeenCalledTimes(3);
    expect(getToken).toHaveBeenCalledWith({ template: "hasura" });
  });

  it("uses the existing account provisioning path for a missing account", async () => {
    const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
      const request: { query: string } = JSON.parse(String(init?.body));
      if (request.query.includes("AccountById")) return response({ data: { user_accounts_by_pk: null } });
      expect(request.query).toContain("mutation ProvisionAccount");
      return response({ data: {
        insert_user_accounts_one: { id: identity.id },
        insert_profiles_one: { id: identity.id },
        insert_band_profiles_one: { profile_id: identity.id },
      } });
    });
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => "token", isSessionActive: () => true, fetcher,
    });
    await expect(backend.loadAccount(identity)).resolves.toEqual(account);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("rejects account and profile writes for a different user", () => {
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => "token", isSessionActive: () => true,
    });
    expect(() => backend.loadAccount({ ...identity, id: "other" })).toThrow(/signed-in user/);
    expect(() => backend.saveOwnProfile(createBasicProfile({ ...account, id: "other" })))
      .toThrow(/signed-in user/);
  });

  it("does not send requests without a token or after the session changes", async () => {
    const fetcher = vi.fn<typeof fetch>();
    let active = true;
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => null, isSessionActive: () => active, fetcher,
    });
    await expect(backend.getOwnAccount()).rejects.toThrow("Sign in to access the backend.");
    active = false;
    await expect(backend.getOwnAccount()).rejects.toThrow("Your session changed.");
    expect(fetcher).not.toHaveBeenCalled();

    active = true;
    const changed = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => { active = false; return "token"; },
      isSessionActive: () => active, fetcher,
    });
    await expect(changed.getOwnProfile()).rejects.toThrow("Your session changed.");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("propagates HTTP, GraphQL and token errors", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({}, 503))
      .mockResolvedValueOnce(response({ errors: [{ message: "permission denied" }] }));
    const backend = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => "token", isSessionActive: () => true, fetcher,
    });
    await expect(backend.getOwnAccount()).rejects.toThrow("Hasura request failed (503).");
    await expect(backend.getOwnProfile()).rejects.toThrow("permission denied");

    const expired = createNativeBackend({
      endpoint: "https://example.test/v1/graphql", userId: identity.id,
      getToken: async () => { throw new Error("Session expired."); },
      isSessionActive: () => true, fetcher,
    });
    await expect(expired.getOwnAccount()).rejects.toThrow("Session expired.");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
