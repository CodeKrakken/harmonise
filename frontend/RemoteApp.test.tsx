import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { App } from "./App";
import { RemoteApp } from "./RemoteApp";
import { sampleProfiles } from "../shared.data";
import type { Profile } from "../shared.types";
import * as ProfileEditorModule from "./components/ProfileEditor/ProfileEditor";

const clerk = vi.hoisted(() => ({
  auth: {
    isLoaded: true,
    isSignedIn: false as boolean | undefined,
    userId: null as string | null | undefined,
    getToken: vi.fn(async () => null as string | null),
    signOut: vi.fn(async () => undefined),
  },
  userState: {
    isLoaded: true,
    isSignedIn: false as boolean | undefined,
    user: null as unknown,
  },
}));

vi.mock("@clerk/react", () => ({
  ClerkProvider: ({
    children,
  }: {
    children: React.ReactNode;
  }) => children,
  useAuth: () => clerk.auth,
  useUser: () => clerk.userState,
}));

vi.mock("./components/RemoteAuthPage/RemoteAuthPage", () => ({
  RemoteAuthPage: ({
    onAuthenticated,
  }: {
    onAuthenticated: () => void;
  }) => (
    <button
      type="button"
      onClick={() => onAuthenticated()}
    >
      Complete authentication
    </button>
  ),
}));

function graphProfile(profile: Profile): Record<string, unknown> {
  const base = {
    id: profile.id,
    account_type: profile.accountType,
    name: profile.name,
    location: profile.location,
    description: profile.description,
    genre: profile.genre,
    profile_image: profile.profileImage,
    contact_email: profile.contactEmail,
    contact_phone: null,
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
      city: profile.city ?? "",
      postcode: profile.postcode ?? "",
      facilities: profile.facilities,
    }],
  };
}

function jsonResponse(
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function setupBackend(options: {
  profiles?: Profile[];
  events?: unknown[];
  account?: unknown;
  requestFailure?: number;
  mutationFailure?: boolean;
  requestError?: unknown;
  history?: unknown[];
  venueAvailability?: unknown;
} = {}) {
  const requests: Array<{
    query: string;
    variables: Record<string, unknown>;
    headers: Headers;
  }> = [];
  const fetcher = vi.fn(async (
    _input: RequestInfo | URL,
    init?: RequestInit,
  ) => {
    if (options.requestError !== undefined) {
      throw options.requestError;
    }

    const body = JSON.parse(String(init?.body)) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    requests.push({
      query: body.query,
      variables: body.variables ?? {},
      headers: new Headers(init?.headers),
    });

    if (options.requestFailure) {
      return jsonResponse({}, options.requestFailure);
    }

    if (body.query.includes("AccountById")) {
      return jsonResponse({
        data: { user_accounts_by_pk: options.account ?? null },
      });
    }

    if (body.query.includes("query Profiles")) {
      return jsonResponse({
        data: {
          profiles: (options.profiles ?? []).map(graphProfile),
        },
      });
    }

    if (body.query.includes("query BookingEvents")) {
      return jsonResponse({
        data: { events: options.events ?? [] },
      });
    }
    if (body.query.includes("query BookingApplications")) {
      return jsonResponse({ data: { gig_applications: [] } });
    }
    if (body.query.includes("query VenueRequests")) {
      return jsonResponse({ data: { venue_booking_requests: [] } });
    }
    if (body.query.includes("query VenueAvailabilities")) {
      return jsonResponse({ data: { venue_availability: [] } });
    }
    if (body.query.includes("query TicketInventory")) {
      return jsonResponse({ data: { ticket_types: [], ticket_availability: [] } });
    }
    if (body.query.includes("query ReviewReputation")) {
      return jsonResponse({ data: { review_reputation: [] } });
    }
    if (body.query.includes("query ProfileReviews")) {
      return jsonResponse({ data: { reviews: [] } });
    }
    if (body.query.includes("query CompletedEventHistory")) {
      return jsonResponse({ data: { completed_event_history: options.history ?? [] } });
    }
    if (body.query.includes("query VenueAvailability")) {
      return jsonResponse({ data: { venue_availability_by_pk: options.venueAvailability ?? null } });
    }

    if (body.query.includes("mutation SaveProfile") && !options.mutationFailure) {
      const operation = body.query.match(/insert_(?:band|venue|promoter)_profiles_one/)?.[0];
      return jsonResponse({ data: {
        insert_profiles_one: { id: clerk.auth.userId },
        [operation ?? "unknown"]: { profile_id: clerk.auth.userId },
      } });
    }

    const operations = [...body.query.matchAll(/(insert_[a-z_]+_one)\s*\(/g)]
      .map((match) => match[1]);
    if (operations.length === 0 || options.mutationFailure) {
      return jsonResponse({ data: Object.fromEntries(
        (operations.length > 0 ? operations : ["unknown"])
          .map((operation) => [operation, null]),
      ) });
    }

    const input = body.variables?.object;
    if (operations.length === 1 && (typeof input !== "object" || input === null)) {
      return jsonResponse({ data: { [operations[0]]: null } });
    }
    const record = typeof input === "object" && input !== null
      ? input as Record<string, unknown>
      : {};
    const id = record.id ?? record.profile_id ?? clerk.auth.userId;
    const data = Object.fromEntries(operations.map((operation) => [
      operation,
      operation === "insert_user_accounts_one" ||
          operation === "insert_profiles_one"
        ? { id }
        : { profile_id: id },
    ]));
    return jsonResponse({
      data,
    });
  });
  vi.stubGlobal("fetch", fetcher);

  return { requests, fetcher };
}

function setSignedIn(
  userId: string,
  user: unknown,
): void {
  clerk.auth.isSignedIn = true;
  clerk.auth.userId = userId;
  clerk.auth.getToken.mockResolvedValue("hasura-session-token");
  clerk.userState.isSignedIn = true;
  clerk.userState.user = user;
}

function renderRemote(path = "/") {
  window.history.pushState({}, "", path);
  return render(<RemoteApp />);
}

describe("RemoteApp", () => {
  beforeEach(() => {
    vi.stubEnv(
      "VITE_CLERK_PUBLISHABLE_KEY",
      "pk_test_example",
    );
    vi.stubEnv(
      "VITE_HASURA_GRAPHQL_ENDPOINT",
      "https://hasura.example.test/v1/graphql",
    );
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "");
    vi.stubEnv("VITE_SHARED_BOOKINGS_WRITE_PREVIEW", "");
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "");
    clerk.auth.isLoaded = true;
    clerk.auth.isSignedIn = false;
    clerk.auth.userId = null;
    clerk.auth.getToken.mockReset();
    clerk.auth.getToken.mockResolvedValue(null);
    clerk.auth.signOut.mockReset();
    clerk.auth.signOut.mockResolvedValue(undefined);
    clerk.userState.isLoaded = true;
    clerk.userState.isSignedIn = false;
    clerk.userState.user = null;
    window.history.pushState({}, "", "/");
  });

  afterEach(() => {
    localStorage.removeItem("live-music-events");
    localStorage.removeItem("live-music-ticket-orders");
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("shows configuration guidance when the public keys are missing", () => {
    vi.stubEnv("VITE_CLERK_PUBLISHABLE_KEY", "");

    render(<RemoteApp />);

    expect(
      screen.getByRole("heading", {
        name: "Backend configuration required",
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("alert"))
      .toHaveTextContent("VITE_CLERK_PUBLISHABLE_KEY");
  });

  it("checks retention for browser-local reservations in remote-auth mode", () => {
    setupBackend();
    localStorage.setItem("live-music-events", JSON.stringify([{
      id: "event", promoterId: "promoter", title: "Past show", description: "Live",
      startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "completed", slots: [],
    }]));
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: "event", eventTitle: "Past show", attendeeName: "Guest",
      attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
      createdAt: "2000-01-01T10:00:00Z",
    }]));
    renderRemote();
    expect(JSON.parse(localStorage.getItem("live-music-ticket-orders") ?? "[]")[0])
      .toMatchObject({ attendeeName: null, attendeeEmail: null, quantity: 1 });
  });

  it("warns when browser-local reservation retention cannot be checked", () => {
    setupBackend();
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: "missing", eventTitle: "Unknown", attendeeName: "Guest",
      attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
      createdAt: "2000-01-01T10:00:00Z",
    }]));
    renderRemote();
    expect(screen.getByRole("alert")).toHaveTextContent("attendee details could not be checked");
  });

  it.each([
    ["/dashboard", "Shared dashboard is unavailable."],
    ["/profile/edit", "Profile editing is unavailable."],
  ])("does not display %s when account loading fails", async (path, message) => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    setSignedIn("missing-account", null);
    setupBackend();
    renderRemote(path);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /shared dashboard/i })).not.toBeInTheDocument();
  });

  it("only exposes experimental profile editing when enabled and signed in", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    setupBackend();
    renderRemote("/profile/edit");
    expect(screen.getByText("Sign in to edit your profile.")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
  });

  it("does not enable the shared editor without its flag", () => {
    setupBackend();
    renderRemote("/profile/edit");
    expect(screen.getByText("Shared profile editing is not enabled.")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
  });

  it("shows advertised venue availability on actual shared profiles", async () => {
    const venue = { ...sampleProfiles[2], id: "shared-venue" };
    setupBackend({ profiles: [venue], venueAvailability: {
      venue_id: venue.id, calendar_enabled: true, available_dates: ["2027-06-01"],
    } });
    renderRemote(`/profiles/${venue.id}`);
    expect(await screen.findByText("2027-06-01")).toBeInTheDocument();
  });

  it("does not fetch shared data for a sample venue", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    const { requests } = setupBackend();
    renderRemote(`/profiles/${sampleProfiles[2].id}`);
    expect(await screen.findByText("Shared availability is unavailable for sample profiles.")).toBeInTheDocument();
    expect(screen.getByText("Shared reputation is unavailable for sample profiles.")).toBeInTheDocument();
    expect(screen.getByText("Shared event history is unavailable for sample profiles.")).toBeInTheDocument();
    expect(requests.some((item) => /VenueAvailability|ReviewReputation|ProfileReviews|CompletedEventHistory/.test(item.query))).toBe(false);
  });

  it("waits for authentication before fetching shared details for a real venue", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    clerk.auth.isLoaded = false;
    const venue = { ...sampleProfiles[2], id: "shared-venue" };
    const { requests } = setupBackend({ profiles: [venue] });
    const page = renderRemote(`/profiles/${venue.id}`);
    expect(await screen.findAllByText("Loading authentication…")).toHaveLength(3);
    expect(requests.some((item) => /VenueAvailability|ReviewReputation|ProfileReviews|CompletedEventHistory/.test(item.query))).toBe(false);
    clerk.auth.isLoaded = true;
    page.rerender(<RemoteApp />);
    expect(await screen.findByText("Open to requests for any date.")).toBeInTheDocument();
    expect(await screen.findByText("Not yet reviewed")).toBeInTheDocument();
    expect(await screen.findByText("No completed events yet.")).toBeInTheDocument();
  });

  it("prevents profile editing while authentication or account identification is incomplete", () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    setupBackend();
    clerk.auth.isLoaded = false;
    const page = renderRemote("/profile/edit");
    expect(screen.getByText("Loading authentication…")).toBeInTheDocument();
    clerk.auth.isLoaded = true;
    clerk.auth.isSignedIn = true;
    clerk.auth.userId = undefined;
    page.rerender(<RemoteApp />);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not identify your signed-in account.");
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
  });

  it("saves the signed-in profile using an authenticated combined mutation", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const user = userEvent.setup();
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    const { requests } = setupBackend({
      profiles: [profile],
      account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });
    renderRemote("/profile/edit");
    const location = await screen.findByLabelText("Location");
    await user.clear(location);
    await user.type(location, "Camden");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(requests.some((item) => item.query.includes("mutation SaveProfile"))).toBe(true));
    const request = requests.find((item) => item.query.includes("mutation SaveProfile"));
    expect(request?.headers.get("authorization")).toBe("Bearer hasura-session-token");
    expect(request?.variables).toMatchObject({ profile: { location: "Camden" } });
  });

  it("does not edit a missing shared profile and can retry the read", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const user = userEvent.setup();
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    const profiles: Profile[] = [];
    setSignedIn(profile.id, null);
    setupBackend({ profiles, account: {
      id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band",
    } });
    renderRemote("/profile/edit");
    expect(await screen.findByText("Your profile could not be found.")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
    profiles.push(profile);
    await user.click(screen.getByRole("button", { name: "Reload saved profile" }));
    expect(await screen.findByLabelText("Location")).toBeInTheDocument();
  });

  it.each(["success", "failure"])("ignores an editor profile read after sign-out on %s", async (outcome) => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    const { fetcher } = setupBackend({
      profiles: [profile], account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });
    const original = fetcher.getMockImplementation();
    if (!original) throw new Error("Missing backend handler.");
    let finish: (response: Response) => void = () => {};
    let fail: (reason: unknown) => void = () => {};
    let readStarted = false;
    fetcher.mockImplementation((input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string; variables?: { where?: Record<string, unknown> } };
      if (body.query.includes("query Profiles") && body.variables?.where?.id) {
        readStarted = true;
        return new Promise((resolve, reject) => { finish = resolve; fail = reject; });
      }
      return original(input, init);
    });
    const page = renderRemote("/profile/edit");
    expect(await screen.findByText("Loading your profile…")).toBeInTheDocument();
    await waitFor(() => expect(readStarted).toBe(true));
    clerk.auth.isSignedIn = false;
    clerk.auth.userId = null;
    page.rerender(<RemoteApp />);
    expect(screen.getByText("Sign in to edit your profile.")).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") finish(jsonResponse({ data: { profiles: [graphProfile(profile)] } }));
      else fail(new Error("Old profile read failed."));
    });
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
    expect(screen.queryByText("Old profile read failed.")).not.toBeInTheDocument();
  });

  it("does not navigate on a completed profile save after sign-out", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const user = userEvent.setup();
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    const { fetcher } = setupBackend({
      profiles: [profile], account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });
    const original = fetcher.getMockImplementation();
    if (!original) throw new Error("Missing backend handler.");
    let finish: (response: Response) => void = () => {};
    fetcher.mockImplementation((input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string };
      if (body.query.includes("mutation SaveProfile")) return new Promise((resolve) => { finish = resolve; });
      return original(input, init);
    });
    const page = renderRemote("/profile/edit");
    await screen.findByLabelText("Location");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(fetcher.mock.calls.some(([, init]) =>
      String(init?.body).includes("mutation SaveProfile"))).toBe(true));
    clerk.auth.isSignedIn = false;
    clerk.auth.userId = null;
    page.rerender(<RemoteApp />);
    expect(screen.getByText("Sign in to edit your profile.")).toBeInTheDocument();
    await act(async () => finish(jsonResponse({ data: {
      insert_profiles_one: { id: profile.id }, insert_band_profiles_one: { profile_id: profile.id },
    } })));
    expect(screen.getByText("Sign in to edit your profile.")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/profile/edit");
  });

  it("reports a non-Error failure while loading the shared editor", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    const { fetcher } = setupBackend({
      profiles: [profile], account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });
    const original = fetcher.getMockImplementation();
    if (!original) throw new Error("Missing backend handler.");
    fetcher.mockImplementation((input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string; variables?: { where?: Record<string, unknown> } };
      if (body.query.includes("query Profiles") && body.variables?.where?.id) return Promise.reject("offline");
      return original(input, init);
    });
    renderRemote("/profile/edit");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your profile.");
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
  });

  it("requires a reload after a non-Error shared profile save failure", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const user = userEvent.setup();
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    const { fetcher } = setupBackend({
      profiles: [profile], account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });
    const original = fetcher.getMockImplementation();
    if (!original) throw new Error("Missing backend handler.");
    fetcher.mockImplementation((input, init) => {
      const body = JSON.parse(String(init?.body)) as { query: string };
      if (body.query.includes("mutation SaveProfile")) return Promise.reject("offline");
      return original(input, init);
    });
    renderRemote("/profile/edit");
    await screen.findByLabelText("Location");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend request failed.");
    expect(screen.getByRole("alert")).toHaveTextContent("Save outcome is uncertain");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
  });

  it("keeps edits after an uncertain remote save and requires reloading before retrying", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const user = userEvent.setup();
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    setupBackend({
      profiles: [profile], mutationFailure: true,
      account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });

    renderRemote("/profile/edit");
    const location = await screen.findByLabelText("Location");
    await user.clear(location);
    await user.type(location, "Camden");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText(/save outcome is uncertain/i)).toBeInTheDocument();
    expect(location).toHaveValue("Camden");
    expect(screen.getByRole("button", { name: "Save profile" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Reload saved profile" }));
    expect(await screen.findByDisplayValue(profile.location)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save profile" })).toBeEnabled();
  });

  it("does not send an edit if the identity changes while its token is being obtained", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const user = userEvent.setup();
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    setSignedIn(profile.id, null);
    const { requests } = setupBackend({
      profiles: [profile],
      account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
    });
    const page = renderRemote("/profile/edit");
    await screen.findByLabelText("Location");
    let resolveToken: (token: string | null) => void = () => {};
    clerk.auth.getToken.mockImplementationOnce(() => new Promise((resolve) => { resolveToken = resolve; }));
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    clerk.auth.userId = "clerk-other";
    page.rerender(<RemoteApp />);
    clerk.auth.userId = profile.id;
    page.rerender(<RemoteApp />);
    await act(async () => { resolveToken("old-token"); });
    expect(requests.some((item) => item.query.includes("mutation SaveProfile"))).toBe(false);
  });

  it("rejects a stale editor save before requesting a token for the new identity", async () => {
    vi.stubEnv("VITE_SHARED_PROFILE_EDIT_PREVIEW", "true");
    const profile = { ...sampleProfiles[0], id: "clerk-band" };
    const saves: Array<(updated: Profile) => Promise<void>> = [];
    const OriginalEditor = ProfileEditorModule.ProfileEditor;
    const editor = vi.spyOn(ProfileEditorModule, "ProfileEditor").mockImplementation((props) => {
      saves.push(props.onSave);
      return <OriginalEditor {...props} />;
    });
    try {
      setSignedIn(profile.id, null);
      const { requests } = setupBackend({
        profiles: [profile],
        account: { id: profile.id, name: profile.name, email: profile.contactEmail, account_type: "band" },
      });
      const page = renderRemote("/profile/edit");
      await screen.findByLabelText("Location");
      const staleSave = saves.at(-1);
      if (!staleSave) throw new Error("Editor save handler not captured.");
      clerk.auth.userId = "clerk-other";
      page.rerender(<RemoteApp />);
      await expect(staleSave(profile)).rejects.toThrow("Your session changed.");
      expect(requests.some((item) => item.query.includes("mutation SaveProfile"))).toBe(false);
    } finally {
      editor.mockRestore();
    }
  });

  it("uses Hasura event reads instead of browser events by default", async () => {
    localStorage.setItem("live-music-events", JSON.stringify([{
      title: "Local-only event",
    }]));
    const { requests } = setupBackend({
      events: [{
        id: "11111111-1111-4111-8111-111111111111",
        promoter_id: "promoter",
        title: "Shared soul night",
        description: "Live",
        starts_at: "2027-07-14T18:00:00Z",
        location: "London",
        ticket_price_pence: 1200,
        capacity: 100,
        status: "open",
        cancelled_at: null,
        status_before_cancellation: null,
        performance_slots: [{
          id: "22222222-2222-4222-8222-222222222222",
          title: "Opening act",
          genre: "Soul",
          start_time: "19:30:00",
          duration_minutes: 45,
          financial_terms: { type: "no_guarantee" },
          status: "available",
        }],
        accepted_event_venues: [],
      }],
    });
    renderRemote("/events");

    expect(await screen.findByText("Shared soul night"))
      .toBeInTheDocument();
    expect(screen.queryByText("Local-only event")).not.toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("BookingEvents")))
      .toBe(true);
    localStorage.removeItem("live-music-events");
  });

  it("allows an authenticated promoter to create Hasura events without booking previews", async () => {
    setSignedIn("clerk-promoter", null);
    const { requests } = setupBackend({
      account: {
        id: "clerk-promoter",
        email: "promoter@example.test",
        name: "Promoter",
        account_type: "promoter",
      },
    });

    renderRemote("/events");

    expect(await screen.findByRole("button", { name: "Create event" }))
      .toBeInTheDocument();
    expect(requests.find((item) => item.query.includes("BookingEvents"))
      ?.headers.get("authorization")).toBe("Bearer hasura-session-token");
    expect(screen.queryByRole("button", { name: "Review applications" }))
      .toBeInTheDocument();
  });

  it("requires sign-in rather than displaying a local dashboard", () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    setupBackend();
    renderRemote("/dashboard");
    expect(screen.getByText(/sign in to view your shared dashboard/i))
      .toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /dashboard/i }))
      .not.toBeInTheDocument();
  });

  it("loads the signed-in shared dashboard without using local bookings", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    setSignedIn("clerk-promoter", null);
    const { requests } = setupBackend({
      account: {
        id: "clerk-promoter", name: "Promoter", email: "promoter@example.com",
        account_type: "promoter",
      },
    });

    renderRemote("/dashboard");
    expect(await screen.findByRole("region", { name: "promoter shared dashboard" }))
      .toBeInTheDocument();
    expect(screen.getByText("No shared events yet.")).toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("BookingEvents"))).toBe(true);
    expect(requests.find((item) => item.query.includes("BookingEvents"))?.headers.get("authorization"))
      .toBe("Bearer hasura-session-token");
  });

  it("uses the shared dashboard by default instead of the localStorage dashboard", async () => {
    setSignedIn("clerk-promoter", null);
    localStorage.setItem("live-music-events", JSON.stringify([{
      id: "local", promoterId: "clerk-promoter", title: "Local-only dashboard event",
      description: "Local", startsAt: "2100-01-01T18:00:00Z", location: "London",
      ticketPricePence: 0, capacity: 100, status: "open", slots: [],
    }]));
    const { requests } = setupBackend({
      account: {
        id: "clerk-promoter", name: "Promoter", email: "promoter@example.com",
        account_type: "promoter",
      },
      events: [{
        id: "11111111-1111-4111-8111-111111111111",
        promoter_id: "clerk-promoter", title: "Hasura dashboard event",
        description: "Shared", starts_at: "2100-01-01T18:00:00Z",
        location: "London", ticket_price_pence: 0, capacity: 100,
        status: "open", cancelled_at: null, status_before_cancellation: null,
        performance_slots: [], accepted_event_venues: [],
      }],
    });

    renderRemote("/dashboard");

    const dashboard = await screen.findByRole("region", {
      name: "promoter shared dashboard",
    });
    expect(dashboard).toHaveTextContent("Hasura dashboard event");
    expect(dashboard).not.toHaveTextContent("Local-only dashboard event");
    expect(requests.some((item) => item.query.includes("BookingEvents"))).toBe(true);
    expect(requests.find((item) => item.query.includes("BookingEvents"))
      ?.headers.get("authorization")).toBe("Bearer hasura-session-token");
  });

  it("does not fetch dashboard data if a signed-in user lacks a Hasura token", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    setSignedIn("clerk-promoter", null);
    clerk.auth.getToken.mockResolvedValue(null);
    const { requests } = setupBackend({
      account: {
        id: "clerk-promoter", name: "Promoter", email: "promoter@example.com",
        account_type: "promoter",
      },
    });
    renderRemote("/dashboard");
    expect(await screen.findByText("Sign in to access the backend.")).toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("BookingEvents"))).toBe(false);
  });

  it("does not fall back to anonymous reads for a signed-in preview", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    setSignedIn("clerk-band", null);
    clerk.auth.getToken.mockResolvedValue(null);
    const { requests } = setupBackend({
      account: {
        id: "clerk-band",
        name: "Band",
        email: "band@example.com",
        account_type: "band",
      },
    });
    renderRemote("/events");
    expect(await screen.findByText("Sign in to access the backend."))
      .toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("BookingEvents")))
      .toBe(false);
  });

  it("waits for a signed-in identity before loading shared events", () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    clerk.auth.isSignedIn = true;
    clerk.auth.userId = undefined;
    const { requests } = setupBackend();
    renderRemote("/events");
    expect(screen.getByText("Could not identify your signed-in account."))
      .toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("BookingEvents")))
      .toBe(false);
  });

  it("waits for authentication to load before requesting shared events", () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    clerk.auth.isLoaded = false;
    const { requests } = setupBackend();
    renderRemote("/events");
    expect(screen.getByText("Loading authentication…")).toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("BookingEvents")))
      .toBe(false);
  });

  it("uses the signed-in token and reloads events when the identity changes", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    setSignedIn("clerk-band", null);
    const { requests } = setupBackend({
      account: {
        id: "clerk-band",
        name: "Band",
        email: "band@example.com",
        account_type: "band",
      },
    });
    const page = renderRemote("/events");
    await screen.findByText("No events published yet.");
    expect(requests.find((item) => item.query.includes("BookingEvents"))
      ?.headers.get("authorization")).toBe("Bearer hasura-session-token");

    clerk.auth.userId = "clerk-other";
    page.rerender(<RemoteApp />);
    await waitFor(() => {
      expect(requests.filter((item) => item.query.includes("BookingEvents")))
        .toHaveLength(2);
    });
  });

  it("enables Hasura applications for the authenticated band without preview flags", async () => {
    setSignedIn("clerk-band", null);
    const { requests } = setupBackend({
        account: {
          id: "clerk-band",
          name: "Band",
          email: "band@example.com",
          account_type: "band",
        },
        events: [{
          id: "11111111-1111-4111-8111-111111111111",
          promoter_id: "clerk-promoter",
          title: "Shared soul night",
          description: "Independent live music.",
          starts_at: "2027-07-14T23:30:00Z",
          location: "Camden",
          ticket_price_pence: 1200,
          capacity: 100,
          status: "open",
          cancelled_at: null,
          status_before_cancellation: null,
          performance_slots: [{
            id: "22222222-2222-4222-8222-222222222222",
            title: "Opening act",
            genre: "Soul",
            start_time: "19:30:00",
            duration_minutes: 45,
            financial_terms: { type: "fixed_fee", amountPence: 5000 },
            status: "available",
          }],
          accepted_event_venues: [],
        }],
    });

    renderRemote("/events");

    expect(await screen.findByRole("button", {
        name: "Apply for Shared soul night",
    })).toBeInTheDocument();
    expect(requests.some((item) =>
        item.query.includes("BookingApplications") &&
        item.headers.get("authorization") === "Bearer hasura-session-token",
    )).toBe(true);
  });

  it("enables shared venue bookings for an authenticated promoter without preview flags", async () => {
    const user = userEvent.setup();
    setSignedIn("clerk-promoter", null);
    const { requests } = setupBackend({
    account: {
      id: "clerk-promoter",
      email: "promoter@example.test",
      name: "Promoter",
      account_type: "promoter",
    },
    });

    renderRemote("/events");

    await screen.findByRole("button", { name: "Create event" });
    await user.click(await screen.findByRole("button", { name: "Manage venue bookings" }));
    await screen.findByRole("region", { name: "Book a venue" });
    expect(requests.some((item) =>
    item.query.includes("VenueRequests") &&
    item.headers.get("authorization") === "Bearer hasura-session-token",
    )).toBe(true);
  });

  it("enables shared venue bookings for an authenticated venue without preview flags", async () => {
    setSignedIn("clerk-venue", null);
    const { requests } = setupBackend({
    account: {
      id: "clerk-venue",
      email: "venue@example.test",
      name: "Venue",
      account_type: "venue",
    },
    });
    const user = userEvent.setup();

    renderRemote("/events");

    await user.click(await screen.findByRole("button", { name: "Manage venue bookings" }));
    expect(await screen.findByRole("checkbox", {
    name: "Use an availability calendar",
    })).toBeInTheDocument();
    expect(requests.some((item) =>
    item.query.includes("VenueAvailability") &&
    item.headers.get("authorization") === "Bearer hasura-session-token",
    )).toBe(true);
  });

  it("only enables experimental shared writes with both preview flags", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    vi.stubEnv("VITE_SHARED_BOOKINGS_WRITE_PREVIEW", "true");
    setSignedIn("clerk-promoter", null);
    setupBackend({
      account: {
        id: "clerk-promoter",
        name: "Promoter",
        email: "promoter@example.com",
        account_type: "promoter",
      },
    });
    const page = renderRemote("/events");
    expect(await screen.findByRole("button", { name: "Create event" }))
      .toBeInTheDocument();

    clerk.auth.userId = "clerk-other";
    page.rerender(<RemoteApp />);
    expect(screen.queryByRole("button", { name: "Create event" }))
      .not.toBeInTheDocument();
  });

  it("enables shared review management without a review preview flag", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    setSignedIn("clerk-promoter", null);
    setupBackend({ account: {
      id: "clerk-promoter", name: "Promoter", email: "promoter@example.com",
      account_type: "promoter",
    } });
    renderRemote("/events");
    expect(await screen.findByRole("button", { name: "Manage reviews" }))
      .toBeInTheDocument();
  });

  it("uses shared reputation instead of profile-stored scores without a preview flag", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    const profile = { ...sampleProfiles[0], reputation: { average: 5, reviewCount: 9 } };
    const { requests } = setupBackend({ profiles: [profile] });
    renderRemote(`/profiles/${profile.id}`);
    expect(await screen.findByText("Not yet reviewed")).toBeInTheDocument();
    expect(screen.queryByText("5.0 from 9 reviews")).not.toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("ReviewReputation"))).toBe(true);
  });

  it("exposes shared ticketing with shared event writes without a ticket preview flag", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    vi.stubEnv("VITE_SHARED_BOOKINGS_WRITE_PREVIEW", "true");
    setupBackend();
    renderRemote("/events");
    await screen.findByText("No events published yet.");
    expect(screen.getByRole("button", { name: "View tickets" })).toBeInTheDocument();
  });

  it("shows shared event history without a history preview flag", async () => {
    vi.stubEnv("VITE_SHARED_BOOKINGS_PREVIEW", "true");
    const profile = sampleProfiles[0];
    const { requests } = setupBackend({ profiles: [profile], history: [{
      profile_id: profile.id, event_id: "event", title: "Past show", starts_at: "2020-01-01T10:00:00Z",
    }] });
    renderRemote(`/profiles/${profile.id}`);
    await screen.findByRole("heading", { name: profile.name });
    expect(await screen.findByText(/Past show/)).toBeInTheDocument();
    expect(requests.some((item) => item.query.includes("CompletedEventHistory"))).toBe(true);
  });

  it("shows configuration guidance when the Hasura endpoint is missing", () => {
    vi.stubEnv("VITE_HASURA_GRAPHQL_ENDPOINT", "");

    render(<RemoteApp />);

    expect(screen.getByRole("alert"))
      .toHaveTextContent("VITE_HASURA_GRAPHQL_ENDPOINT");
  });

  it("uses the remote app outside the test-only demo mode", () => {
    vi.stubEnv("MODE", "development");
    vi.stubEnv("VITE_HASURA_GRAPHQL_ENDPOINT", "");

    render(<App />);

    expect(
      screen.getByRole("heading", {
        name: "Backend configuration required",
      }),
    ).toBeInTheDocument();
  });

  it("shows sample previews when Hasura has no profiles", async () => {
    const { requests } = setupBackend();

    renderRemote();

    expect(await screen.findByRole("link", {
      name: /The Night Owls/,
    })).toBeVisible();
    expect(screen.getByRole("link", {
      name: /North Star Sessions/,
    })).toBeVisible();
    expect(screen.getByRole("link", {
      name: /The Lantern Room/,
    })).toBeVisible();
    expect(requests[0].headers.get("authorization")).toBeNull();
  });

  it("labels sample previews and distinguishes them from real profiles", async () => {
    const profile = { ...sampleProfiles[0], id: "real-band", name: "Real Band" };
    setupBackend({ profiles: [profile] });
    renderRemote();
    expect(await screen.findByText("Real Band")).toBeInTheDocument();
    const realLink = screen.getByRole("link", { name: /Real Band/ });
    expect(realLink).not.toHaveTextContent("Sample profile");
    expect(screen.getAllByText("Sample profile")).toHaveLength(2);
  });

  it("loads a remote profile and returns to previews when its details are clicked", async () => {
    const remoteProfile = {
      ...sampleProfiles[0],
      id: "clerk-band-id",
      name: "Remote Night Owls",
    };
    setupBackend({ profiles: [remoteProfile] });
    const user = userEvent.setup();

    renderRemote();

    await user.click(await screen.findByRole("link", {
      name: /Remote Night Owls/,
    }));
    expect(await screen.findByRole("heading", {
      name: "Remote Night Owls",
    })).toBeVisible();
    await user.click(screen.getByRole("article"));

    expect(await screen.findByRole("link", {
      name: /Remote Night Owls/,
    })).toBeVisible();
  });

  it("keeps a profile open when a profile action link is clicked", async () => {
    setupBackend({ profiles: [sampleProfiles[0]] });
    const user = userEvent.setup();

    renderRemote();

    await user.click(await screen.findByRole("link", {
      name: /The Night Owls/,
    }));
    const contactLink = await screen.findByRole("link", {
      name: "Contact",
    });
    contactLink.addEventListener(
      "click",
      (event) => event.preventDefault(),
      { once: true },
    );
    await user.click(contactLink);

    expect(screen.getByRole("heading", {
      name: "The Night Owls",
    })).toBeVisible();
  });

  it("offers a keyboard-accessible link back from remote profiles", async () => {
    setupBackend();
    const user = userEvent.setup();
    renderRemote();
    await user.click(await screen.findByRole("link", { name: /the night owls/i }));
    await user.click(await screen.findByRole("link", { name: "Back to profiles" }));
    expect(await screen.findByRole("link", { name: /north star sessions/i })).toBeInTheDocument();
  });

  it("opens bundled profile details as read-only fallbacks", async () => {
    setupBackend();
    const user = userEvent.setup();

    renderRemote();

    await user.click(await screen.findByRole("link", {
      name: /The Night Owls/,
    }));
    expect(await screen.findByText("Four vocal microphones."))
      .toBeVisible();
  });

  it("shows profile loading errors instead of hiding backend failures", async () => {
    setupBackend({ requestFailure: 503 });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Hasura request failed (503).");
  });

  it("does not use a success-shaped fallback for malformed profile responses", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ data: { profiles: null } }));
    vi.stubGlobal("fetch", fetcher);

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Hasura returned invalid profiles.");
  });

  it("loads the current account and role dashboard from Hasura", async () => {
    const { requests } = setupBackend({
      account: {
        id: "clerk-promoter-id",
        name: "Remote Promoter",
        email: "promoter@example.com",
        account_type: "promoter",
      },
    });
    setSignedIn("clerk-promoter-id", {
      firstName: "Remote Promoter",
      primaryEmailAddress: {
        emailAddress: "promoter@example.com",
      },
      unsafeMetadata: {
        accountType: "promoter",
        username: "Remote Promoter",
      },
    });
    const user = userEvent.setup();

    renderRemote();

    expect(await screen.findByText("Remote Promoter"))
      .toBeVisible();
    expect(requests.some((request) =>
      request.headers.get("authorization") ===
        "Bearer hasura-session-token",
    )).toBe(true);
    await user.click(screen.getByRole("link", { name: "Dashboard" }));
    expect(await screen.findByRole("region", {
      name: "promoter shared dashboard",
    })).toBeVisible();
    expect(requests.some((request) => request.query.includes("BookingEvents")))
      .toBe(true);
  });

  it("provisions a missing account and all role profiles from Clerk signup metadata", async () => {
    const { requests } = setupBackend({
      account: null,
    });
    setSignedIn("clerk-new-user", {
      firstName: "New Venue",
      primaryEmailAddress: {
        emailAddress: "venue@example.com",
      },
      unsafeMetadata: {
        accountType: "venue",
        username: "New Venue",
      },
    });

    renderRemote();

    expect(await screen.findByText("New Venue"))
      .toBeVisible();
    expect(requests.filter((request) =>
      request.query.includes("insert_"),
    )).toHaveLength(1);
    const accountProvision = requests.find((request) =>
      request.query.includes("ProvisionAccount"),
    );

    expect(accountProvision?.variables).toMatchObject({
      account: {
        email: "venue@example.com",
        name: "New Venue",
        account_type: "venue",
      },
      profile: { account_type: "venue" },
    });
    expect(accountProvision?.query)
      .toContain("insert_venue_profiles_one");
  });

  it.each([
    ["band", "Band User"],
    ["promoter", "Promoter User"],
    ["venue", "Venue User"],
  ] as const)(
    "provisions a new %s account using Clerk profile metadata",
    async (accountType, name) => {
      setupBackend({ account: null });
      setSignedIn(`clerk-${accountType}`, {
        firstName: null,
        emailAddresses: [
          { emailAddress: `${accountType}@example.com` },
        ],
        unsafeMetadata: { accountType, name },
      });

      renderRemote();

      expect(await screen.findByText(name)).toBeVisible();
    },
  );

  it("reports authenticated Clerk users without a linked account", async () => {
    setupBackend({ account: null });
    setSignedIn("clerk-unlinked-user", {
      firstName: "Unlinked User",
      primaryEmailAddress: {
        emailAddress: "unlinked@example.com",
      },
      unsafeMetadata: {},
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("This Clerk user has no Harmonise account.");
  });

  it("handles absent user metadata for a signed-in Clerk session", async () => {
    setupBackend({ account: null });
    clerk.auth.isSignedIn = true;
    clerk.auth.userId = "clerk-no-user";
    clerk.userState.user = {
      firstName: "No Metadata",
      primaryEmailAddress: {
        emailAddress: "none@example.com",
      },
      unsafeMetadata: null,
    };

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("This Clerk user has no Harmonise account.");
  });

  it("shows a profile detail request error", async () => {
    setupBackend({ requestFailure: 503 });

    renderRemote(`/profiles/${sampleProfiles[0].id}`);

    expect(await screen.findByRole("heading", {
      name: "Hasura request failed (503).",
    })).toBeVisible();
  });

  it("shows a generic message for non-Error profile request failures", async () => {
    setupBackend({ requestError: "offline" });

    renderRemote(`/profiles/${sampleProfiles[0].id}`);

    expect(await screen.findByRole("heading", {
      name: "Could not load this profile.",
    })).toBeVisible();
  });

  it("routes an optional profile id to a not-found state", async () => {
    setupBackend();

    renderRemote("/profiles");

    expect(await screen.findByRole("heading", {
      name: "Profile not found.",
    })).toBeVisible();
  });

  it("ignores profile results after the profile page unmounts", async () => {
    const resolveRequests: Array<(response: Response) => void> = [];
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => {
      resolveRequests.push(resolve);
    }));
    vi.stubGlobal("fetch", fetcher);

    const { unmount } = renderRemote(
      `/profiles/${sampleProfiles[0].id}`,
    );
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    unmount();

    await act(async () => {
      resolveRequests.forEach((resolveRequest) => {
        resolveRequest(jsonResponse({
          data: { profiles: [graphProfile(sampleProfiles[0])] },
        }));
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  it("ignores profile errors after the profile page unmounts", async () => {
    const rejectRequests: Array<(cause: unknown) => void> = [];
    const fetcher = vi.fn(() => new Promise<Response>((_resolve, reject) => {
      rejectRequests.push(reject);
    }));
    vi.stubGlobal("fetch", fetcher);

    const { unmount } = renderRemote(
      `/profiles/${sampleProfiles[0].id}`,
    );
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    unmount();

    await act(async () => {
      rejectRequests.forEach((rejectRequest) => {
        rejectRequest("network unavailable");
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  it("reports missing account data returned by Hasura", async () => {
    setupBackend({
      account: {
        id: "clerk-user",
        name: "Incomplete",
        email: "incomplete@example.com",
        account_type: "unknown",
      },
    });
    setSignedIn("clerk-user", {
      firstName: "Incomplete",
      primaryEmailAddress: {
        emailAddress: "incomplete@example.com",
      },
      unsafeMetadata: {},
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Hasura returned an invalid account.");
  });

  it("does not accept account data belonging to a different Clerk identity", async () => {
    setupBackend({
      account: {
        id: "another-user",
        name: "Private account name",
        email: "private@example.com",
        account_type: "band",
      },
    });
    setSignedIn("clerk-user", {
      firstName: "Signed-in user",
      primaryEmailAddress: { emailAddress: "signed-in@example.com" },
      unsafeMetadata: {},
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Hasura returned an account for a different user.");
    expect(screen.queryByText("Private account name"))
      .not.toBeInTheDocument();
  });

  it("reports failed account provisioning mutations", async () => {
    setupBackend({
      account: null,
      mutationFailure: true,
    });
    setSignedIn("clerk-new-user", {
      firstName: "New Band",
      primaryEmailAddress: {
        emailAddress: "newband@example.com",
      },
      unsafeMetadata: { accountType: "band" },
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Hasura did not save account.");
  });

  it("provisions a new account only once across concurrent effect runs", async () => {
    const { fetcher } = setupBackend({ account: null });
    let accountExists = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const account = {
      id: "clerk-new-user",
      name: "New Venue",
      email: "venue@example.com",
      account_type: "venue",
    };
    const provisions: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const { query } = JSON.parse(String(init?.body)) as { query: string };
      if (query.includes("AccountById")) {
        await gate;
        return jsonResponse({
          data: { user_accounts_by_pk: accountExists ? account : null },
        });
      }
      if (query.includes("ProvisionAccount")) {
        provisions.push(query);
        if (accountExists) {
          return jsonResponse({ errors: [{
            message: 'Uniqueness violation. duplicate key value violates unique constraint "user_accounts_pkey"',
          }] });
        }
        accountExists = true;
        return jsonResponse({ data: {
          insert_user_accounts_one: { id: account.id },
          insert_profiles_one: { id: account.id },
          insert_venue_profiles_one: { profile_id: account.id },
        } });
      }
      return fetcher(input, init);
    }));
    const clerkUser = () => ({
      firstName: "New Venue",
      primaryEmailAddress: { emailAddress: "venue@example.com" },
      unsafeMetadata: { accountType: "venue", username: "New Venue" },
    });
    setSignedIn(account.id, clerkUser());
    window.history.pushState({}, "", "/");
    const page = render(<StrictMode><RemoteApp /></StrictMode>);

    clerk.userState.user = clerkUser();
    page.rerender(<StrictMode><RemoteApp /></StrictMode>);
    clerk.auth.getToken = vi.fn(async () => "hasura-session-token");
    page.rerender(<StrictMode><RemoteApp /></StrictMode>);
    release();

    expect(await screen.findByText("New Venue")).toBeVisible();
    expect(provisions).toHaveLength(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("signs out and shows sign-out errors", async () => {
    setupBackend({
      account: {
        id: "clerk-user",
        name: "User",
        email: "user@example.com",
        account_type: "band",
      },
    });
    setSignedIn("clerk-user", {
      firstName: "User",
      primaryEmailAddress: { emailAddress: "user@example.com" },
      unsafeMetadata: {},
    });
    clerk.auth.signOut.mockRejectedValue(
      new Error("Session could not be closed."),
    );
    const user = userEvent.setup();

    renderRemote();
    await user.click(await screen.findByRole("button", {
      name: "Sign out",
    }));

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Session could not be closed.");
  });

  it("clears the current account after signing out", async () => {
    setupBackend({
      account: {
        id: "clerk-user",
        name: "User",
        email: "user@example.com",
        account_type: "band",
      },
    });
    setSignedIn("clerk-user", {
      firstName: "User",
      primaryEmailAddress: { emailAddress: "user@example.com" },
      unsafeMetadata: {},
    });
    const user = userEvent.setup();

    renderRemote();
    await user.click(await screen.findByRole("button", {
      name: "Sign out",
    }));

    expect(clerk.auth.signOut).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(screen.queryByText("User")).not.toBeInTheDocument();
    });
  });

  it("reports non-Error sign-out failures", async () => {
    setupBackend({
      account: {
        id: "clerk-user",
        name: "User",
        email: "user@example.com",
        account_type: "band",
      },
    });
    setSignedIn("clerk-user", {
      firstName: "User",
      primaryEmailAddress: { emailAddress: "user@example.com" },
      unsafeMetadata: {},
    });
    clerk.auth.signOut.mockRejectedValue("sign-out failure");
    const user = userEvent.setup();

    renderRemote();
    await user.click(await screen.findByRole("button", {
      name: "Sign out",
    }));

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Could not sign out.");
  });

  it("refreshes remote profiles after authentication completes", async () => {
    const { requests } = setupBackend();
    setSignedIn("clerk-registered-user", {
      firstName: "Registered User",
      primaryEmailAddress: {
        emailAddress: "registered@example.com",
      },
      unsafeMetadata: { accountType: "band" },
    });
    const user = userEvent.setup();

    renderRemote("/login");
    await user.click(await screen.findByRole("button", {
      name: "Complete authentication",
    }));

    expect(await screen.findByText("Registered User"))
      .toBeVisible();
    await waitFor(() => {
      expect(requests.filter((request) =>
        request.query.includes("query Profiles"),
      )).toHaveLength(2);
    });
  });

  it("shows a clear message when profile refresh fails with a non-Error value", async () => {
    setupBackend({ requestError: "offline" });
    const user = userEvent.setup();

    renderRemote("/login");
    await user.click(await screen.findByRole("button", {
      name: "Complete authentication",
    }));

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Could not load profiles.");
  });

  it("shows profile not found for an unknown profile id", async () => {
    setupBackend();

    renderRemote("/profiles/not-a-profile");

    expect(await screen.findByRole("heading", {
      name: "Profile not found.",
    })).toBeVisible();
  });

  it("uses Clerk email aliases and reports malformed metadata", async () => {
    setupBackend({ account: null });
    setSignedIn("clerk-user", {
      firstName: "Metadata User",
      emailAddresses: [
        { emailAddress: "alias@example.com" },
      ],
      unsafeMetadata: { accountType: "artist" },
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("This Clerk user has no Harmonise account.");
  });

  it("does not provision when metadata has no usable account name", async () => {
    setupBackend({ account: null });
    setSignedIn("clerk-no-name", {
      firstName: null,
      emailAddresses: [{ emailAddress: "no-name@example.com" }],
      unsafeMetadata: { accountType: "band" },
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("This Clerk user has no Harmonise account.");
  });

  it("waits for the Clerk user resource before loading account details", async () => {
    setupBackend();
    clerk.auth.isSignedIn = true;
    clerk.auth.userId = "clerk-pending-user";
    clerk.userState.isLoaded = false;
    clerk.userState.isSignedIn = undefined;

    renderRemote();

    await waitFor(() => {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
  });

  it("waits for Clerk authentication to finish before account loading", () => {
    clerk.auth.isLoaded = false;
    setSignedIn("clerk-pending-auth", {
      firstName: "Pending User",
      primaryEmailAddress: {
        emailAddress: "pending@example.com",
      },
      unsafeMetadata: {},
    });

    renderRemote();

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("Loading your account…"))
      .not.toBeInTheDocument();
  });

  it("clears account loading when Clerk has no user id", () => {
    setupBackend();
    clerk.auth.isSignedIn = true;
    clerk.auth.userId = undefined;
    clerk.userState.isSignedIn = true;
    clerk.userState.user = {
      firstName: "No Id",
      primaryEmailAddress: {
        emailAddress: "no-id@example.com",
      },
      unsafeMetadata: {},
    };

    renderRemote();

    expect(screen.queryByText("Loading your account…"))
      .not.toBeInTheDocument();
  });

  it("shows a generic error for non-Error account lookups", async () => {
    setupBackend({ requestError: "offline" });
    setSignedIn("clerk-offline", {
      firstName: "Offline User",
      primaryEmailAddress: {
        emailAddress: "offline@example.com",
      },
      unsafeMetadata: {},
    });

    renderRemote();

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Could not load your account.");
  });

  it("ignores account results after the app unmounts", async () => {
    let resolveAccount: (response: Response) => void = () => undefined;
    const fetcher = vi.fn(async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const { query } = JSON.parse(String(init?.body)) as {
        query: string;
      };
      if (query.includes("AccountById")) {
        return new Promise<Response>((resolve) => {
          resolveAccount = resolve;
        });
      }

      return jsonResponse({ data: { profiles: [] } });
    });
    vi.stubGlobal("fetch", fetcher);
    setSignedIn("clerk-user", {
      firstName: "User",
      primaryEmailAddress: { emailAddress: "user@example.com" },
      unsafeMetadata: {},
    });

    const { unmount } = renderRemote();
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    unmount();

    await act(async () => {
      resolveAccount(jsonResponse({
        data: {
          user_accounts_by_pk: {
            id: "clerk-user",
            name: "User",
            email: "user@example.com",
            account_type: "band",
          },
        },
      }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  it("ignores account lookup errors after the app unmounts", async () => {
    let rejectAccount: (cause: unknown) => void = () => undefined;
    const fetcher = vi.fn(async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      const { query } = JSON.parse(String(init?.body)) as {
        query: string;
      };
      if (query.includes("AccountById")) {
        return new Promise<Response>((_resolve, reject) => {
          rejectAccount = reject;
        });
      }

      return jsonResponse({ data: { profiles: [] } });
    });
    vi.stubGlobal("fetch", fetcher);
    setSignedIn("clerk-user", {
      firstName: "User",
      primaryEmailAddress: { emailAddress: "user@example.com" },
      unsafeMetadata: {},
    });

    const { unmount } = renderRemote();
    await waitFor(() => {
      expect(fetcher).toHaveBeenCalledTimes(2);
    });
    unmount();

    await act(async () => {
      rejectAccount("network unavailable");
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  });

  it("shows auth-triggered profile loading errors", async () => {
    setupBackend({ requestFailure: 503 });
    const user = userEvent.setup();

    renderRemote("/login");
    await user.click(await screen.findByRole("button", {
      name: "Complete authentication",
    }));

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Hasura request failed (503).");
  });
});
