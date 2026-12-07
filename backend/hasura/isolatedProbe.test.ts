// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  checkIsolatedAccountProfileIsolation,
  checkIsolatedPermissions,
  checkIsolatedReservationIsolation,
} from "./isolatedProbe";

function fetchResponses(responses: unknown[]) {
  return vi.fn(async () => Response.json(responses.shift()));
}

describe("isolated account and profile permission probe", () => {
  const endpoint = "http://127.0.0.1:8080/v1/graphql";
  const fixtures = {
    firstId: "clerk-test-band",
    secondId: "clerk-test-venue",
    firstToken: "first-user-token",
    secondToken: "second-user-token",
    firstProfileDescription: "Band profile",
    secondProfileDescription: "Venue profile",
  };
  const profiles = [
    { id: fixtures.firstId, account_type: "band", name: "Test band", description: fixtures.firstProfileDescription, contact_email: "band@example.test" },
    { id: fixtures.secondId, account_type: "venue", name: "Test venue", description: fixtures.secondProfileDescription, contact_email: "venue@example.test" },
  ];

  it("verifies private account isolation, public profiles and blocked cross-owner edits", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const body = JSON.parse(String(options?.body)) as { query: string; variables?: Record<string, unknown> };
      const token = new Headers(options?.headers).get("authorization");
      if (body.query.includes("AnonymousAccountAccess")) {
        return Response.json({ errors: [{
          message: "field 'user_accounts' not found in type: 'query_root'",
          extensions: { code: "validation-failed" },
        }] });
      }
      if (body.query.includes("PublicProfileAccess")) {
        return Response.json({ data: { profiles } });
      }
      if (body.query.includes("PrivateAccountIsolation")) {
        const id = token === `Bearer ${fixtures.firstToken}` ? fixtures.firstId : fixtures.secondId;
        return Response.json({ data: {
          user_accounts: [{ id, email: `${id}@example.test` }],
          profiles,
        } });
      }
      if (body.query.includes("CrossOwnerProfileUpdate")) {
        const description = body.variables?.id === fixtures.secondId
          ? "Venue profile"
          : "Band profile";
        expect(body.variables?.description).toBe(description);
        return Response.json({ data: { update_profiles: { affected_rows: 0 } } });
      }
      return Response.json({ errors: [{ message: "Unexpected operation." }] });
    });

    await checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    );

    expect(fetcher).toHaveBeenCalledTimes(6);
    for (const [, options] of fetcher.mock.calls) {
      expect(options?.redirect).toBe("error");
      expect(options?.method).toBe("POST");
    }
    expect(fetcher.mock.calls[0][1]?.headers)
      .not.toHaveProperty("authorization");
  });

  it("rejects unsafe fixtures before issuing requests", async () => {
    const fetcher = vi.fn(async () => Response.json({}));
    await expect(checkIsolatedAccountProfileIsolation(
      "", endpoint, fixtures, fetcher,
    )).rejects.toThrow();
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, { ...fixtures, secondId: fixtures.firstId }, fetcher,
    )).rejects.toThrow("distinct");
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, { ...fixtures, secondToken: fixtures.firstToken }, fetcher,
    )).rejects.toThrow("distinct");
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, { ...fixtures, firstProfileDescription: "" }, fetcher,
    )).rejects.toThrow("descriptions");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("fails if anonymous users can query account records", async () => {
    const fetcher = fetchResponses([{ data: { user_accounts: [] } }]);
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    )).rejects.toThrow("Anonymous access to private account data");
  });

  it("rejects an unrelated anonymous GraphQL error", async () => {
    const fetcher = fetchResponses([{ errors: [{ message: "Invalid query." }] }]);
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    )).rejects.toThrow("Anonymous access to private account data");
  });

  it.each([
    ["HTTP failure", async () => new Response("", { status: 503 }), "request failed (503)"],
    ["invalid JSON", async () => new Response("not JSON"), "invalid JSON"],
    ["response stream failure", async () => {
      const response = Response.json({});
      vi.spyOn(response, "json").mockRejectedValue(new Error("Stream failed."));
      return response;
    }, "Stream failed."],
  ])("reports an account-probe %s", async (_label, respond, message) => {
    const fetcher = vi.fn(respond);
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    )).rejects.toThrow(message);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it("rejects malformed or incomplete public profile results", async () => {
    for (const result of [
      { data: { profiles: [] } },
      { data: { profiles: [null, profiles[1]] } },
      { data: { profiles: [profiles[0], profiles[0]] } },
      { data: { profiles: [{ ...profiles[0], contact_email: 5 }, profiles[1]] } },
      { data: { profiles }, errors: [] },
    ]) {
      const fetcher = fetchResponses([
        { errors: [{ message: "user_accounts unavailable" }] },
        result,
      ]);
      await expect(checkIsolatedAccountProfileIsolation(
        "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
      )).rejects.toThrow("Anonymous public profile access");
    }
  });

  it("rejects private account query errors and mismatched profile descriptions", async () => {
    const denied = { errors: [{ message: "user_accounts unavailable" }] };
    const privateErrorFetcher = fetchResponses([
      denied,
      { data: { profiles } },
      { data: { user_accounts: [], profiles }, errors: [] },
    ]);
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, privateErrorFetcher,
    )).rejects.toThrow("Authenticated account data isolation");

    const wrongDescription = [
      profiles[0],
      { ...profiles[1], description: "Unexpected fixture" },
    ];
    const descriptionFetcher = fetchResponses([
      denied,
      { data: { profiles: wrongDescription } },
    ]);
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, descriptionFetcher,
    )).rejects.toThrow("Anonymous public profile access");
  });

  it("fails when another user's private account row is visible", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const query = JSON.parse(String(options?.body)) as { query: string };
      if (query.query.includes("AnonymousAccountAccess")) {
        return Response.json({ errors: [{
          message: "field 'user_accounts' not found in type: 'query_root'",
          extensions: { code: "validation-failed" },
        }] });
      }
      if (query.query.includes("PublicProfileAccess")) return Response.json({ data: { profiles } });
      if (query.query.includes("PrivateAccountIsolation")) return Response.json({ data: {
        user_accounts: [
          { id: fixtures.firstId, email: "first@example.test" },
          { id: fixtures.secondId, email: "second@example.test" },
        ],
        profiles,
      } });
      return Response.json({ data: { update_profiles: { affected_rows: 0 } } });
    });
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    )).rejects.toThrow("account data isolation");
  });

  it("fails when a cross-owner profile update is accepted", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const query = JSON.parse(String(options?.body)) as { query: string };
      if (query.query.includes("AnonymousAccountAccess")) {
        return Response.json({ errors: [{
          message: "field 'user_accounts' not found in type: 'query_root'",
          extensions: { code: "validation-failed" },
        }] });
      }
      if (query.query.includes("PublicProfileAccess")) return Response.json({ data: { profiles } });
      if (query.query.includes("PrivateAccountIsolation")) {
        const token = new Headers(options?.headers).get("authorization");
        const id = token === `Bearer ${fixtures.firstToken}` ? fixtures.firstId : fixtures.secondId;
        return Response.json({ data: {
          user_accounts: [{ id, email: `${id}@example.test` }],
          profiles,
        } });
      }
      return Response.json({ data: { update_profiles: { affected_rows: 1 } } });
    });
    await expect(checkIsolatedAccountProfileIsolation(
      "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    )).rejects.toThrow("cross-owner profile update");
  });

  it("rejects errors returned by the cross-owner update mutation", async () => {
    const fetcher = fetchResponses([
    { errors: [{ message: "user_accounts unavailable" }] },
    { data: { profiles } },
    { data: {
      user_accounts: [{ id: fixtures.firstId, email: "first@example.test" }],
      profiles,
    } },
    { data: { update_profiles: null }, errors: [] },
    ]);
    await expect(checkIsolatedAccountProfileIsolation(
    "YES_ISOLATED_ONLY", endpoint, fixtures, fetcher,
    )).rejects.toThrow("cross-owner profile update");
  });
});

describe("isolated read-only permission probe", () => {
  it("checks anonymous denial and authenticated access without following redirects", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const headers = new Headers(options?.headers);
      return Response.json(headers.has("authorization")
        ? { data: { ticket_reservations: [] } }
        : { errors: [{ message: "field 'ticket_reservations' not found in type: 'query_root'",
          extensions: { code: "validation-failed" } }] });
    });

    await checkIsolatedPermissions("YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql", "test-token", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, options] of fetcher.mock.calls) {
      expect(options?.redirect).toBe("error");
      expect(options?.method).toBe("POST");
    }
  });

  it("fails closed if the target is unsafe or anonymous reservation reads succeed", async () => {
    const fetcher = vi.fn(async () => Response.json({ data: { ticket_reservations: [] } }));
    await expect(checkIsolatedPermissions(undefined, "http://127.0.0.1:8080/v1/graphql", "token", fetcher))
      .rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    await expect(checkIsolatedPermissions("YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql", "token", fetcher))
      .rejects.toThrow("Anonymous");
    await expect(checkIsolatedPermissions("YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql", "", fetcher))
      .rejects.toThrow("token");
  });

  it("rejects unrelated anonymous GraphQL errors instead of treating them as proof of denial", async () => {
    const fetcher = vi.fn(async () => Response.json({
      errors: [{ message: "invalid field elsewhere", extensions: { code: "validation-failed" } }],
    }));
    await expect(checkIsolatedPermissions(
      "YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql", "token", fetcher,
    )).rejects.toThrow("Anonymous denial did not match");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed or denied authenticated reads after a valid anonymous denial", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) =>
      new Headers(options?.headers).has("authorization")
        ? Response.json({ data: { ticket_reservations: [] }, errors: [{ message: "Permission denied" }] })
        : Response.json({ errors: [{ message: "ticket_reservations not found",
          extensions: { code: "validation-failed" } }] }));
    await expect(checkIsolatedPermissions(
      "YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql", "token", fetcher,
    )).rejects.toThrow("Authenticated reservation access did not match");
  });

  it("reports HTTP failures instead of interpreting them as permission results", async () => {
    const fetcher = vi.fn(async () => new Response("Unavailable", { status: 503 }));
    await expect(checkIsolatedPermissions(
      "YES_ISOLATED_ONLY", "http://127.0.0.1:8080/v1/graphql", "token", fetcher,
    )).rejects.toThrow("Isolated GraphQL request failed (503)");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("isolated reservation row-isolation probe", () => {
  const endpoint = "http://127.0.0.1:8080/v1/graphql";
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const fixtures = { firstId: first, secondId: second, firstToken: "first", secondToken: "second", unrelatedToken: "unrelated" };

  it("verifies each fixture owner can read only their own reservation and an unrelated user sees neither", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const token = new Headers(options?.headers).get("authorization");
      const rows = token === "Bearer first" ? [{ id: first, attendee_name: "Guest", attendee_email: "guest@example.test" }]
        : token === "Bearer second" ? [{ id: second, attendee_name: "Other", attendee_email: "other@example.test" }] : [];
      return Response.json({ data: { ticket_reservations: rows } });
    });
    await checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(3);
    for (const [, options] of fetcher.mock.calls) {
      expect(options?.redirect).toBe("error");
      expect(options?.method).toBe("POST");
      expect(JSON.parse(String(options?.body)).variables).toEqual({ ids: [first, second] });
    }
  });

  it("rejects unsafe configuration before making requests", async () => {
    const fetcher = vi.fn(async () => Response.json({}));
    await expect(checkIsolatedReservationIsolation("", endpoint, fixtures, fetcher)).rejects.toThrow();
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, { ...fixtures, secondId: first }, fetcher))
      .rejects.toThrow("distinct");
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, { ...fixtures, firstId: "invalid" }, fetcher))
      .rejects.toThrow("reservation IDs");
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, { ...fixtures, unrelatedToken: "" }, fetcher))
      .rejects.toThrow("tokens");
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, { ...fixtures, secondToken: "first" }, fetcher))
      .rejects.toThrow("distinct");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["both rows are visible", [{ id: first, attendee_name: "Guest", attendee_email: "guest@example.test" },
      { id: second, attendee_name: "Other", attendee_email: "other@example.test" }]],
    ["the owner's fixture is missing", []],
    ["private fields are missing", [{ id: first }]],
  ])("fails if %s", async (_description, rows) => {
    const fetcher = vi.fn(async () => Response.json({ data: { ticket_reservations: rows } }));
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, fetcher))
      .rejects.toThrow("reservation row isolation");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("fails on GraphQL and transport errors rather than treating them as empty rows", async () => {
    const graphql = vi.fn(async () => Response.json({ data: { ticket_reservations: [] }, errors: [{ message: "denied" }] }));
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, graphql))
      .rejects.toThrow("reservation row isolation");
    const unavailable = vi.fn(async () => new Response("", { status: 503 }));
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, unavailable))
      .rejects.toThrow("Isolated GraphQL request failed (503)");
  });

  it("fails when an unrelated user can read another user's reservation", async () => {
    const fetcher = vi.fn(async (_url: string | URL | Request, options?: RequestInit) => {
      const token = new Headers(options?.headers).get("authorization");
      const id = token === "Bearer second" ? second : first;
      return Response.json({ data: { ticket_reservations: [{ id, attendee_name: "Guest", attendee_email: "guest@example.test" }] } });
    });
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, fetcher))
      .rejects.toThrow("reservation row isolation");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("fails without exposing the response body when GraphQL returns invalid JSON", async () => {
    const fetcher = vi.fn(async () => new Response("not JSON"));
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, fetcher))
      .rejects.toThrow("Isolated GraphQL returned invalid JSON.");
  });

  it("reports a response stream failure instead of treating it as invalid JSON", async () => {
    const response = Response.json({});
    vi.spyOn(response, "json").mockRejectedValue(new Error("Response stream failed."));
    const fetcher = vi.fn(async () => response);
    await expect(checkIsolatedReservationIsolation("YES_ISOLATED_ONLY", endpoint, fixtures, fetcher))
      .rejects.toThrow("Response stream failed.");
  });
});
