// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { checkIsolatedPermissions } from "./isolatedProbe";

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
