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
});
