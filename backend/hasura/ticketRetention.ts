import pg from "pg";

function retentionConnectionString(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Invalid retention database configuration.");
  }
  if ((url.protocol !== "postgres:" && url.protocol !== "postgresql:") ||
    !url.hostname || !url.pathname || url.pathname === "/" || url.hash ||
    [...url.searchParams.keys()].some((key) => key !== "sslmode") ||
    url.searchParams.getAll("sslmode").some((mode) => mode !== "verify-full") ||
    url.searchParams.getAll("sslmode").length > 1) {
    throw new Error("Invalid retention database configuration.");
  }
  url.searchParams.delete("sslmode");
  return url.toString();
}

async function runTicketRetention(connectionString: string): Promise<number> {
  const client = new pg.Client({
    connectionString: retentionConnectionString(connectionString),
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
    statement_timeout: 30_000,
    query_timeout: 35_000,
  });
  try {
    await client.connect();
    const result = await client.query<{ count: number }>(
      "SELECT public.anonymise_expired_ticket_reservations() AS count",
    );
    const count = result.rows[0]?.count;
    if (result.rows.length !== 1 || !Number.isSafeInteger(count) || count < 0) {
      throw new Error("Invalid retention result.");
    }
    return count;
  } finally {
    await client.end();
  }
}

async function runTicketRetentionCli(
  env: NodeJS.ProcessEnv,
  output: Pick<Console, "log" | "error">,
): Promise<number> {
  try {
    if (env.HARMONISE_RETENTION_CONFIRMATION !== "YES_DRAFT_ONLY" ||
      !env.HARMONISE_RETENTION_DATABASE_URL) {
      throw new Error("Retention configuration is incomplete.");
    }
    const count = await runTicketRetention(env.HARMONISE_RETENTION_DATABASE_URL);
    output.log(`Ticket retention completed; anonymised: ${count}.`);
    return 0;
  } catch {
    output.error("Ticket retention failed. Check restricted operator diagnostics and configuration.");
    return 1;
  }
}

export { runTicketRetention, runTicketRetentionCli };
