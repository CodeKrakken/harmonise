// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { createNeonBranchReader, createNeonDatabaseEvidenceReader, createNeonEndpointReader } from "./neonControlPlane";
import type { BranchOrigin, DatabaseTarget } from "./disposableTarget";

const target: DatabaseTarget = {
  project: "separate-project", branch: "br-disposable",
  database: "neondb", role: "harmonise_test_runtime",
};
const origin: BranchOrigin = {
  kind: "empty-parent", parentProject: target.project,
  parentBranch: "br-parent", reviewedEmpty: true,
};
const endpoint = {
  id: "ep-disposable", host: "ep-disposable.example.test", type: "read_write",
  project_id: target.project, branch_id: target.branch, disabled: false,
};

function responses(overrides: Record<string, unknown> = {}) {
  const project = "/projects/separate-project";
  const payloads: Record<string, unknown> = {
    [project]: { project: { id: target.project } },
    [`${project}/branches/br-disposable`]: {
      branch: { id: target.branch, project_id: target.project, parent_id: "br-parent" },
    },
    [`${project}/branches/br-parent`]: { branch: { id: "br-parent", project_id: target.project } },
    [`${project}/branches/br-disposable/databases`]: {
      databases: [{ id: 1, branch_id: target.branch, name: target.database }],
    },
    [`${project}/branches/br-disposable/endpoints`]: { endpoints: [endpoint] },
    ...overrides,
  };
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe("https://console.neon.tech");
    expect(init?.method).toBe("GET");
    expect(init?.redirect).toBe("error");
    const path = url.pathname.replace("/api/v2", "");
    return Response.json(payloads[path] ?? {}, { status: 200 });
  });
}

describe("Neon endpoint evidence", () => {
  it("returns the independently retrieved database ID with branch, parent and endpoint evidence", async () => {
    const fetcher = responses();
    await expect(createNeonDatabaseEvidenceReader(target, origin, "test-secret", fetcher)()).resolves.toEqual({
      project: target.project, branch: target.branch, parent: "br-parent",
      database: { id: 1, name: target.database },
      endpoints: [{ id: endpoint.id, host: endpoint.host, type: endpoint.type }],
    });
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it("retrieves endpoints only after authenticating the project, branch and database", async () => {
    const fetcher = responses();
    await expect(createNeonEndpointReader(target, origin, "test-secret", fetcher)()).resolves.toEqual([
      { id: endpoint.id, host: endpoint.host, type: endpoint.type },
    ]);
    expect(fetcher).toHaveBeenCalledTimes(5);
    expect(new URL(String(fetcher.mock.calls[4][0])).pathname).toContain("/branches/br-disposable/endpoints");
  });

  it("does not request endpoints when branch evidence fails", async () => {
    const fetcher = responses({
      "/projects/separate-project/branches/br-disposable": {
        branch: { id: target.branch, project_id: target.project, parent_id: "br-other" },
      },
    });
    await expect(createNeonEndpointReader(target, origin, "test-secret", fetcher)()).rejects.toThrow();
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith("/endpoints"))).toBe(false);
  });

  it("does not claim a parent identity when the provider omits it", async () => {
    const fetcher = responses({
      "/projects/separate-project/branches/br-disposable": {
        branch: { id: target.branch, project_id: target.project },
      },
    });
    await expect(createNeonDatabaseEvidenceReader(target,
      { kind: "schema-only-project", reviewedSchemaOnly: true }, "test-secret", fetcher)())
      .rejects.toThrow(/parent identity/);
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith("/endpoints"))).toBe(false);
  });

  it("rejects incomplete, wrong, disabled and ambiguous endpoint evidence", async () => {
    const path = "/projects/separate-project/branches/br-disposable/endpoints";
    for (const endpoints of [
      [],
      [{ ...endpoint, project_id: "other-project" }],
      [{ ...endpoint, branch_id: "br-other" }],
      [{ ...endpoint, host: "https://example.test/secret" }],
      [{ ...endpoint, host: undefined }],
      [{ ...endpoint, disabled: true }],
      [{ ...endpoint, type: "unknown" }],
      [endpoint, endpoint],
    ]) {
      await expect(createNeonEndpointReader(target, origin, "test-secret",
        responses({ [path]: { endpoints } }))()).rejects.toThrow();
    }
  });

  it("fails closed when endpoint access is denied", async () => {
    const valid = responses();
    const fetcher = vi.fn<typeof fetch>(async (input, init) =>
      String(input).endsWith("/endpoints") ? new Response(null, { status: 403 }) : valid(input, init));
    await expect(createNeonEndpointReader(target, origin, "test-secret", fetcher)()).rejects.toThrow("(403)");
  });
});

describe("Neon control-plane branch reader", () => {
  it("retrieves matching project, lineage and database evidence using the verifier reader interface", async () => {
    const fetcher = responses();
    const readBranch = createNeonBranchReader(target, origin, "test-secret", fetcher);
    await expect(readBranch()).resolves.toEqual({
      project: target.project, branch: target.branch, parent: "br-parent",
    });
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(fetcher.mock.calls[0][1]?.headers).toEqual({ authorization: "Bearer test-secret" });
  });

  it("rejects missing credentials and forbidden targets before requests", async () => {
    const fetcher = responses();
    await expect(createNeonBranchReader(target, origin, undefined, fetcher)()).rejects.toThrow(/credentials/);
    await expect(createNeonBranchReader(
      { ...target, branch: "br-shy-flower-bjkkupp1" }, origin, "secret", fetcher,
    )()).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects authentication failure and sanitizes network errors", async () => {
    const denied = vi.fn<typeof fetch>(async () => new Response(null, { status: 403 }));
    await expect(createNeonBranchReader(target, origin, "secret", denied)()).rejects.toThrow("(403)");
    const unavailable = vi.fn<typeof fetch>(async () => { throw new Error("secret"); });
    await expect(createNeonBranchReader(target, origin, "secret", unavailable)())
      .rejects.toThrow(/^Neon identity request failed\.$/);
  });

  it("rejects non-object identity responses and missing database lists", async () => {
    const invalidProject = responses({ "/projects/separate-project": null });
    await expect(createNeonBranchReader(target, origin, "secret", invalidProject)())
      .rejects.toThrow("Neon returned incomplete identity evidence.");
    const noDatabases = responses({
      "/projects/separate-project/branches/br-disposable/databases": { databases: null },
    });
    await expect(createNeonBranchReader(target, origin, "secret", noDatabases)())
      .rejects.toThrow("Neon database identity does not match.");
  });

  it("rejects inconsistent project, lineage, parent and database evidence", async () => {
    const prefix = "/projects/separate-project";
    const cases = [
      { [prefix]: { project: { id: "other-project" } } },
      { [`${prefix}/branches/br-disposable`]: { branch: { id: target.branch, project_id: "other", parent_id: "br-parent" } } },
      { [`${prefix}/branches/br-disposable`]: { branch: { id: target.branch, project_id: target.project, parent_id: "br-other" } } },
      { [`${prefix}/branches/br-parent`]: { branch: { id: "br-parent", project_id: "other" } } },
      { [`${prefix}/branches/br-disposable/databases`]: { databases: [{ id: 1, branch_id: "br-other", name: target.database }] } },
      { [`${prefix}/branches/br-disposable/databases`]: { databases: [] } },
      { [`${prefix}/branches/br-disposable/databases`]: { databases: [{ name: target.database }] } },
      { [`${prefix}/branches/br-disposable/databases`]: { databases: [
        { id: 1, branch_id: target.branch, name: target.database },
        { id: 1, branch_id: target.branch, name: "another" },
      ] } },
      { [`${prefix}/branches/br-disposable/databases`]: { databases: [
        { id: 1, branch_id: target.branch, name: target.database },
        { id: 2, branch_id: target.branch, name: target.database },
      ] } },
    ];
    for (const bad of cases) {
      await expect(createNeonBranchReader(target, origin, "secret", responses(bad))()).rejects.toThrow();
    }
  });

  it("rejects invalid provider responses", async () => {
    const invalid = vi.fn<typeof fetch>(async () => new Response("not json"));
    await expect(createNeonBranchReader(target, origin, "secret", invalid)()).rejects.toThrow(/invalid/);
  });
});
