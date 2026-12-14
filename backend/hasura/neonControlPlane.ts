import { assertDisposableOrigin, assertMatchingDatabaseIdentity } from "./disposableTarget";
import type { BranchOrigin, DatabaseTarget } from "./disposableTarget";
import type { VerificationReaders } from "./disposableVerification";

const NEON_API = "https://console.neon.tech/api/v2";

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Neon returned incomplete identity evidence.");
  }
  return value as Record<string, unknown>;
}

async function readNeon(path: string, apiKey: string, fetcher: typeof fetch): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetcher(`${NEON_API}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new Error("Neon identity request failed.");
  }
  if (!response.ok) throw new Error(`Neon identity request failed (${response.status}).`);
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error("Neon returned invalid identity evidence.");
  }
  return object(payload);
}

type NeonBranchEvidence = {
  project: string;
  branch: string;
  parent: string | null;
  database: { id: number; name: string };
};

function createNeonDatabaseReader(
  target: DatabaseTarget,
  origin: BranchOrigin,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
): () => Promise<NeonBranchEvidence> {
  return async () => {
    assertMatchingDatabaseIdentity(target, target);
    assertDisposableOrigin(target, origin);
    if (!apiKey?.trim()) throw new Error("Neon API credentials are required.");

    const read = (path: string) => readNeon(path, apiKey, fetcher);

    const projectPath = `/projects/${encodeURIComponent(target.project)}`;
    const project = object((await read(projectPath)).project);
    if (project.id !== target.project) throw new Error("Neon project identity does not match.");
    const branch = object((await read(`${projectPath}/branches/${encodeURIComponent(target.branch)}`)).branch);
    if (branch.id !== target.branch || branch.project_id !== project.id ||
        (branch.parent_id !== undefined &&
          (typeof branch.parent_id !== "string" || !/^br-[-a-z0-9]+$/.test(branch.parent_id)))) {
      throw new Error("Neon branch identity does not match.");
    }
    const parent = branch.parent_id === undefined ? null : branch.parent_id;
    if (origin.kind === "empty-parent") {
      if (parent !== origin.parentBranch) throw new Error("Neon parent branch does not match.");
      const parentBranch = object((await read(`${projectPath}/branches/${encodeURIComponent(parent)}`)).branch);
      if (parentBranch.id !== parent || parentBranch.project_id !== project.id) {
        throw new Error("Neon parent branch identity does not match.");
      }
    }
    const databases = (await read(`${projectPath}/branches/${encodeURIComponent(target.branch)}/databases`)).databases;
    if (!Array.isArray(databases)) throw new Error("Neon database identity does not match.");
    const parsed = databases.map((value: unknown) => {
      const database = object(value);
      if (database.branch_id !== branch.id || typeof database.name !== "string" ||
          typeof database.id !== "number" || !Number.isSafeInteger(database.id) || database.id <= 0) {
        throw new Error("Neon database identity does not match.");
      }
      return { id: database.id, name: database.name };
    });
    const matches = parsed.filter((database) => database.name === target.database);
    if (matches.length !== 1 || new Set(parsed.map((database) => database.id)).size !== parsed.length ||
        new Set(parsed.map((database) => database.name)).size !== parsed.length) {
      throw new Error("Neon database identity does not match.");
    }
    return { project: target.project, branch: target.branch, parent, database: matches[0] };
  };
}

function createNeonBranchReader(
  target: DatabaseTarget,
  origin: BranchOrigin,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
): VerificationReaders["branch"] {
  const read = createNeonDatabaseReader(target, origin, apiKey, fetcher);
  return async () => {
    const { project, branch, parent } = await read();
    return { project, branch, parent };
  };
}

type NeonEndpoint = {
  id: string;
  host: string;
  type: "read_only" | "read_write";
};

function createNeonDatabaseEvidenceReader(
  target: DatabaseTarget,
  origin: BranchOrigin,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
): () => Promise<NeonBranchEvidence & { endpoints: NeonEndpoint[] }> {
  const readDatabase = createNeonDatabaseReader(target, origin, apiKey, fetcher);
  return async () => {
    const database = await readDatabase();
    if (database.parent === null) {
      throw new Error("Neon parent identity is unavailable.");
    }
    if (!apiKey?.trim()) throw new Error("Neon API credentials are required.");
    const path = `/projects/${encodeURIComponent(target.project)}/branches/${encodeURIComponent(target.branch)}/endpoints`;
    const payload = await readNeon(path, apiKey, fetcher);
    if (!Array.isArray(payload.endpoints) || payload.endpoints.length === 0) {
      throw new Error("Neon endpoint evidence is incomplete.");
    }
    const endpoints = payload.endpoints.map((value: unknown): NeonEndpoint => {
      const endpoint = object(value);
      if (endpoint.project_id !== target.project || endpoint.branch_id !== target.branch ||
          typeof endpoint.id !== "string" || !/^ep-[-a-z0-9]+$/.test(endpoint.id) ||
          typeof endpoint.host !== "string" ||
          !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(endpoint.host) ||
          (endpoint.type !== "read_only" && endpoint.type !== "read_write") ||
          endpoint.disabled !== false) {
        throw new Error("Neon endpoint identity is unavailable or ambiguous.");
      }
      return { id: endpoint.id, host: endpoint.host, type: endpoint.type };
    });
    if (new Set(endpoints.map((endpoint) => endpoint.id)).size !== endpoints.length ||
        new Set(endpoints.map((endpoint) => endpoint.host)).size !== endpoints.length) {
      throw new Error("Neon endpoint evidence is ambiguous.");
    }
    return { ...database, endpoints };
  };
}

function createNeonEndpointReader(
  target: DatabaseTarget,
  origin: BranchOrigin,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
): () => Promise<NeonEndpoint[]> {
  const read = createNeonDatabaseEvidenceReader(target, origin, apiKey, fetcher);
  return async () => (await read()).endpoints;
}

export { createNeonBranchReader, createNeonDatabaseEvidenceReader, createNeonEndpointReader };
