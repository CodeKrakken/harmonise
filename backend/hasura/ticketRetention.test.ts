// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  connect: vi.fn(),
  query: vi.fn(),
  end: vi.fn(),
  create: vi.fn(),
}));

vi.mock("pg", () => ({
  default: {
    Client: class {
      constructor(options: unknown) { database.create(options); }
      connect = database.connect;
      query = database.query;
      end = database.end;
    },
  },
}));

import { runTicketRetention, runTicketRetentionCli } from "./ticketRetention";

describe("ticket retention worker", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    database.connect.mockResolvedValue(undefined);
    database.query.mockResolvedValue({ rows: [{ count: 2 }] });
    database.end.mockResolvedValue(undefined);
  });

  it("uses verified TLS and runs the anonymisation once, returning only the count", async () => {
    await expect(runTicketRetention("postgres://worker:secret@example.test/db?sslmode=verify-full"))
      .resolves.toBe(2);
    expect(database.create).toHaveBeenCalledWith(expect.objectContaining({
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 10000,
      statement_timeout: 30000,
      query_timeout: 35000,
    }));
    expect(database.query).toHaveBeenCalledWith(
      "SELECT public.anonymise_expired_ticket_reservations() AS count",
    );
    expect(database.end).toHaveBeenCalledOnce();
  });

  it.each([
    "",
    "https://example.test/db",
    "postgres://worker@example.test/",
    "postgres://worker@example.test/db?sslmode=disable",
    "postgres://worker@example.test/db?ssl=true",
    "postgres://worker@example.test/db?sslmode=verify-full&sslmode=verify-full",
  ])("rejects unsafe or invalid database configuration", async (connectionString) => {
    await expect(runTicketRetention(connectionString)).rejects.toThrow("Invalid retention database configuration.");
    expect(database.create).not.toHaveBeenCalled();
  });

  it("closes the connection and surfaces database failures", async () => {
    database.query.mockRejectedValue(new Error("database failure"));
    await expect(runTicketRetention("postgres://worker@example.test/db")).rejects.toThrow("database failure");
    expect(database.end).toHaveBeenCalledOnce();
  });

  it.each([
    { rows: [] },
    { rows: [{ count: -1 }] },
    { rows: [{ count: 1.5 }] },
    { rows: [{ count: 1 }, { count: 2 }] },
  ])("rejects an invalid result rather than reporting success", async ({ rows }) => {
    database.query.mockResolvedValue({ rows });
    await expect(runTicketRetention("postgres://worker@example.test/db"))
      .rejects.toThrow("Invalid retention result.");
    expect(database.end).toHaveBeenCalledOnce();
  });

  it("reports a successful scheduled run without printing credentials", async () => {
    const output = { log: vi.fn(), error: vi.fn() };
    const result = await runTicketRetentionCli({
      HARMONISE_RETENTION_CONFIRMATION: "YES_DRAFT_ONLY",
      HARMONISE_RETENTION_DATABASE_URL: "postgres://worker:secret@example.test/db",
    }, output);
    expect(result).toBe(0);
    expect(output.log).toHaveBeenCalledWith("Ticket retention completed; anonymised: 2.");
    expect(output.error).not.toHaveBeenCalled();
  });

  it("fails closed without explicit confirmation or configuration", async () => {
    const output = { log: vi.fn(), error: vi.fn() };
    expect(await runTicketRetentionCli({}, output)).toBe(1);
    expect(database.create).not.toHaveBeenCalled();
    expect(output.error).toHaveBeenCalledWith("Ticket retention failed. Check restricted operator diagnostics and configuration.");
  });

  it("reports failure without leaking database errors or secrets", async () => {
    const output = { log: vi.fn(), error: vi.fn() };
    database.connect.mockRejectedValue(new Error("secret attendee@example.test"));
    expect(await runTicketRetentionCli({
      HARMONISE_RETENTION_CONFIRMATION: "YES_DRAFT_ONLY",
      HARMONISE_RETENTION_DATABASE_URL: "postgres://worker:secret@example.test/db",
    }, output)).toBe(1);
    expect(output.error).toHaveBeenCalledWith("Ticket retention failed. Check restricted operator diagnostics and configuration.");
    expect(output.log).not.toHaveBeenCalled();
    expect(database.end).toHaveBeenCalledOnce();
  });
});
