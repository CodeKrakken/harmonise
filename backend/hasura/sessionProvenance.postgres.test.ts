// @vitest-environment node
import { randomUUID } from "node:crypto";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdir, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertCompletionLock } from "./marketplaceRunLifecycle";

// Set these to a local PostgreSQL installation; no connection URL is accepted.
// HARMONISE_PG_SHARE is needed when using a relocatable PostgreSQL package.
const bin = process.env.HARMONISE_PG_BIN;
const share = process.env.HARMONISE_PG_SHARE;
const suite = bin ? describe : describe.skip;
const root = resolve(`.pg-contract-${randomUUID().slice(0, 8)}`);
const socket = `${root}/socket`;
const port = 55432;
const run = randomUUID();
const otherRun = randomUUID();
let server: ChildProcess | undefined;
let createdRoot = false;
let admin: pg.Client;
let a: pg.Client;
let b: pg.Client;
const backendPids = new WeakMap<pg.Client, number>();

const auth = (user: string, session = user) => JSON.stringify({
  "x-hasura-role": "user", "x-hasura-user-id": user,
  "x-hasura-session-id": `sess_${session}`,
});
const promoter = auth("promoter");
const band = auth("band");
const venue = auth("venue");

async function connect(user = "pgtest") {
  const client = new pg.Client({
    host: socket, port, user, database: "postgres", ssl: false,
    connectionTimeoutMillis: 1000,
  });
  await client.connect();
  backendPids.set(client, (await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid);
  return client;
}

async function call(client: pg.Client, name: string, values: unknown[]) {
  const args = values.map((_, i) => `$${i + 1}`).join(", ");
  return client.query(`SELECT * FROM public.test_${name}(${args})`, values);
}

async function publish() {
  const event = randomUUID(), slot = randomUUID();
  await call(a, "publish_event", [event, "Show", "Live", "2030-07-14T19:00:00Z",
    "London", 0, 100, JSON.stringify([{ id: slot, title: "Slot", genre: "Jazz",
      startTime: "19:30", durationMinutes: 45, financialTerms: { type: "no_guarantee" },
      status: "available" }]), promoter]);
  return { event, slot };
}

async function waitBlocked(blocked: pg.Client, blocker: pg.Client) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const result = await admin.query("SELECT $2::int = ANY(pg_blocking_pids($1)) AS blocked",
      [backendPids.get(blocked), backendPids.get(blocker)]);
    if (result.rows[0].blocked) return;
    await sleep(25);
  }
  throw new Error("Expected PostgreSQL to report the second transaction blocked by the first");
}

async function race(first: () => Promise<pg.QueryResult>, second: () => Promise<pg.QueryResult>,
  secondError?: RegExp) {
  await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  await b.query("BEGIN ISOLATION LEVEL READ COMMITTED");
  let pending: Promise<pg.QueryResult> | undefined;
  try {
    const firstResult = await first();
    expect(firstResult.rowCount).toBe(1);
    pending = second();
    // Attach a handler immediately, including when a regression rejects before it blocks.
    const outcome = pending.then(value => ({ value }), error => ({ error }));
    await waitBlocked(b, a);
    await a.query("COMMIT");
    const result = await outcome;
    if (secondError) {
      expect("error" in result && result.error instanceof Error && result.error.message)
        .toMatch(secondError);
      await b.query("ROLLBACK");
    } else {
      if ("error" in result) throw result.error;
      expect(result.value.rowCount).toBe(1);
      await b.query("COMMIT");
    }
  } finally {
    await a.query("ROLLBACK");
    if (pending) await pending.catch(() => undefined);
    await b.query("ROLLBACK");
  }
}

suite("local PostgreSQL session provenance and cancellation", () => {
  beforeAll(async () => {
    await mkdir(root, { mode: 0o700 });
    createdRoot = true;
    await mkdir(socket, { mode: 0o700 });
    const init = spawnSync(`${bin}/initdb`, [
      "-D", `${root}/data`, "-U", "pgtest", "-A", "trust", "--no-locale", "-E", "UTF8",
      ...(share ? ["-L", share] : []),
    ], { encoding: "utf8" });
    if (init.status !== 0) throw new Error(`initdb failed: ${init.stderr || init.stdout}`);
    server = spawn(`${bin}/postgres`, ["-D", `${root}/data`, "-k", socket, "-p", String(port),
      "-c", "listen_addresses=", "-c", "unix_socket_permissions=0700"], { stdio: "ignore" });
    const deadline = Date.now() + 10000;
    while (true) {
      try { admin = await connect(); break; } catch (error) {
        if (server.exitCode !== null || Date.now() > deadline) throw error;
        await sleep(50);
      }
    }
    await admin.query("CREATE ROLE harmonise_test_operator NOLOGIN; CREATE ROLE harmonise_test_runtime NOLOGIN");
    for (const migration of [
      "001_accounts_and_profiles", "1796574701235_events_and_performance_slots",
      "1796590000000_applications_and_bookings", "1796600000000_venue_availability_and_bookings",
      "1796610000000_reviews_and_event_history", "1796620000000_ticketing",
      "1796630000000_event_cancellation",
    ]) {
      const sql = await readFile(`hasura/migrations/default/${migration}/up.sql`, "utf8");
      await admin.query(`BEGIN; ${sql}\n COMMIT;`);
    }
    await admin.query(await readFile(
      "hasura/test-only/migrations/1796640000000_session_provenance/up.sql", "utf8"));
    await admin.query(await readFile(
      "hasura/test-only/migrations/1796650000000_verified_run_cleanup/up.sql", "utf8"));
    await admin.query(await readFile(
      "hasura/test-only/migrations/1796680000000_run_completion_lock/up.sql", "utf8"));
    await admin.query(`
      CREATE ROLE test_operator_login LOGIN INHERIT;
      GRANT harmonise_test_operator TO test_operator_login;
      INSERT INTO public.user_accounts (id, email, name, account_type) VALUES
        ('promoter', 'p@example.test', 'Promoter', 'promoter'),
        ('band', 'b@example.test', 'Band', 'band'),
        ('venue', 'v@example.test', 'Venue', 'venue');
      INSERT INTO public.profiles (id, account_type, name, contact_email)
        SELECT id, account_type, name, email FROM public.user_accounts;
      INSERT INTO public.promoter_profiles (profile_id) VALUES ('promoter');
      INSERT INTO public.band_profiles (profile_id) VALUES ('band');
      INSERT INTO public.venue_profiles (profile_id) VALUES ('venue');
      SET ROLE harmonise_test_operator;
    `);
    for (const id of [run, otherRun]) {
      await admin.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2)",
        [id, ["promoter", "band", "venue"]]);
    }
    for (const [id, sid, user] of [[run, "sess_promoter", "promoter"],
      [run, "sess_promoter2", "promoter"], [run, "sess_band", "band"],
      [run, "sess_venue", "venue"], [otherRun, "sess_other", "promoter"],
      [otherRun, "sess_otherband", "band"], [otherRun, "sess_othervenue", "venue"]]) {
      await admin.query("SELECT harmonise_test.enrol_session($1, $2, $3, now() + interval '1 hour')",
        [id, sid, user]);
    }
    await admin.query("RESET ROLE");
    a = await connect(); b = await connect();
    await a.query("SET ROLE harmonise_test_runtime; SET statement_timeout = '8s'");
    await b.query("SET ROLE harmonise_test_runtime; SET statement_timeout = '8s'");
  }, 60000);

  afterAll(async () => {
    await Promise.all([a?.end(), b?.end(), admin?.end()]);
    if (server && server.exitCode === null) {
      const exited = new Promise<void>(resolveExit => server!.once("exit", () => resolveExit()));
      server.kill("SIGTERM");
      await exited;
    }
    if (createdRoot) await rm(root, { recursive: true, force: true });
  }, 15000);

  for (const cancelFirst of [false, true]) {
    it(`serializes application and cancellation (cancel first: ${cancelFirst})`, async () => {
      const { event, slot } = await publish();
      const application = randomUUID();
      const apply = (c: pg.Client) => call(c, "apply_to_slot", [application, slot, "hello", band]);
      const cancel = (c: pg.Client) => call(c, "cancel_event", [event, promoter]);
      await race(() => cancelFirst ? cancel(a) : apply(a), () => cancelFirst ? apply(b) : cancel(b),
        cancelFirst ? /not available/i : undefined);
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
      expect((await admin.query("SELECT status, status_before_cancellation FROM public.gig_applications WHERE id=$1",
        [application])).rows).toEqual(cancelFirst ? [] : [{ status: "cancelled", status_before_cancellation: "pending" }]);
    });

    it(`serializes invitation acceptance and cancellation (cancel first: ${cancelFirst})`, async () => {
      const { event, slot } = await publish();
      const application = randomUUID();
      await call(a, "apply_to_slot", [application, slot, "hello", band]);
      await call(a, "invite_application", [application, promoter]);
      const accept = (c: pg.Client) => call(c, "respond_to_invitation", [application, "accept", band]);
      const cancel = (c: pg.Client) => call(c, "cancel_event", [event, promoter]);
      await race(() => cancelFirst ? cancel(a) : accept(a), () => cancelFirst ? accept(b) : cancel(b),
        cancelFirst ? /no longer open|no longer active/i : undefined);
      expect((await admin.query("SELECT status, status_before_cancellation FROM public.gig_applications WHERE id=$1",
        [application])).rows).toEqual([{ status: "cancelled", status_before_cancellation: cancelFirst ? "invited" : "accepted" }]);
      expect((await admin.query("SELECT status FROM public.confirmed_bookings WHERE application_id=$1",
        [application])).rows).toEqual(cancelFirst ? [] : [{ status: "cancelled" }]);
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
    });

    it(`serializes venue requests and cancellation (cancel first: ${cancelFirst})`, async () => {
      const { event } = await publish();
      const request = randomUUID();
      const requestVenue = (c: pg.Client) => call(c, "request_venue", [request, event, "venue", promoter]);
      const cancel = (c: pg.Client) => call(c, "cancel_event", [event, promoter]);
      await race(() => cancelFirst ? cancel(a) : requestVenue(a), () => cancelFirst ? requestVenue(b) : cancel(b),
        cancelFirst ? /only open events/i : undefined);
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
      expect((await admin.query("SELECT status, status_before_cancellation FROM public.venue_booking_requests WHERE id=$1",
        [request])).rows).toEqual(cancelFirst ? [] : [{ status: "cancelled", status_before_cancellation: "pending" }]);
    });

    it(`serializes venue acceptance and cancellation (cancel first: ${cancelFirst})`, async () => {
      const { event } = await publish();
      const request = randomUUID();
      await call(a, "request_venue", [request, event, "venue", promoter]);
      const accept = (c: pg.Client) => call(c, "respond_to_venue_request", [request, "accept", venue]);
      const cancel = (c: pg.Client) => call(c, "cancel_event", [event, promoter]);
      await race(() => cancelFirst ? cancel(a) : accept(a), () => cancelFirst ? accept(b) : cancel(b),
        cancelFirst ? /no longer pending|only open events/i : undefined);
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
      expect((await admin.query("SELECT status, status_before_cancellation FROM public.venue_booking_requests WHERE id=$1",
        [request])).rows).toEqual([{ status: "cancelled", status_before_cancellation: cancelFirst ? "pending" : "accepted" }]);
    });

    it(`serializes two promoter sessions in one run (cancel first: ${cancelFirst})`, async () => {
      const { event } = await publish();
      const request = randomUUID();
      const requestVenue = (c: pg.Client) =>
        call(c, "request_venue", [request, event, "venue", auth("promoter", "promoter2")]);
      const cancel = (c: pg.Client) => call(c, "cancel_event", [event, promoter]);
      await race(() => cancelFirst ? cancel(a) : requestVenue(a),
        () => cancelFirst ? requestVenue(b) : cancel(b),
        cancelFirst ? /only open events/i : undefined);
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
      expect((await admin.query("SELECT status, status_before_cancellation FROM public.venue_booking_requests WHERE id=$1",
        [request])).rows).toEqual(cancelFirst ? [] : [{ status: "cancelled", status_before_cancellation: "pending" }]);
      expect((await admin.query(`SELECT session_id, operation FROM harmonise_test.mutation_history
        WHERE record_type='venue_booking_requests' AND record_id=$1 ORDER BY id`, [request])).rows)
        .toEqual(cancelFirst ? [] : [
          { session_id: "sess_promoter2", operation: "INSERT" },
          { session_id: "sess_promoter", operation: "UPDATE" },
        ]);
    });
  }

  it("blocks an unowned introduction behind cancellation and rejects it", async () => {
    const { event, slot } = await publish();
    const application = randomUUID();
    const owner = await connect();
    let pending: Promise<pg.QueryResult> | undefined;
    try {
      await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await owner.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      expect((await call(a, "cancel_event", [event, promoter])).rowCount).toBe(1);
      pending = owner.query("SELECT * FROM public.apply_to_slot($1,$2,'hello',$3::json)",
        [application, slot, band]);
      const outcome = pending.then(value => ({ value }), error => ({ error }));
      await waitBlocked(owner, a);
      await a.query("COMMIT");
      const result = await outcome;
      expect("error" in result && result.error instanceof Error && result.error.message)
        .toMatch(/not available/i);
      await owner.query("ROLLBACK");
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
      expect((await admin.query("SELECT id FROM public.gig_applications WHERE id=$1", [application])).rows)
        .toEqual([]);
    } finally {
      await a.query("ROLLBACK");
      if (pending) await pending.catch(() => undefined);
      await owner.query("ROLLBACK");
      await owner.end();
    }
  });

  it("blocks cancellation behind an unowned attempt, then rejects the introduction", async () => {
    const { event, slot } = await publish();
    const application = randomUUID();
    const owner = await connect();
    let pending: Promise<pg.QueryResult> | undefined;
    try {
      await owner.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
      await owner.query("SELECT id FROM public.events WHERE id=$1 FOR UPDATE", [event]);
      pending = call(a, "cancel_event", [event, promoter]);
      const outcome = pending.then(value => ({ value }), error => ({ error }));
      await waitBlocked(a, owner);
      await expect(owner.query("SELECT * FROM public.apply_to_slot($1,$2,'hello',$3::json)",
        [application, slot, band])).rejects.toThrow(/enrolled session/i);
      await owner.query("ROLLBACK");
      const result = await outcome;
      if ("error" in result) throw result.error;
      expect(result.value.rowCount).toBe(1);
      await a.query("COMMIT");
      expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
        .toEqual([{ status: "cancelled" }]);
      expect((await admin.query("SELECT id FROM public.gig_applications WHERE id=$1", [application])).rows)
        .toEqual([]);
    } finally {
      await owner.query("ROLLBACK");
      if (pending) await pending.catch(() => undefined);
      await a.query("ROLLBACK");
      await owner.end();
    }
  });

  it("blocks a cross-run cancellation behind the owning run and rejects it", async () => {
    const { event } = await publish();
    await race(() => call(a, "cancel_event", [event, promoter]),
      () => call(b, "cancel_event", [event, auth("promoter", "other")]), /provenance/i);
    expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
      .toEqual([{ status: "cancelled" }]);
    expect((await admin.query(`SELECT DISTINCT run_id FROM harmonise_test.mutation_history
      WHERE record_type='events' AND record_id=$1`, [event])).rows).toEqual([{ run_id: run }]);
  });

  it("refuses cancellation when provenance points to a missing related record", async () => {
    const { event } = await publish();
    await admin.query(`INSERT INTO harmonise_test.provenance
      (record_type, record_id, event_id, run_id, created_by_session)
      VALUES ('gig_applications', $1, $2, $3, 'sess_band')`, [randomUUID(), event, run]);
    await expect(call(a, "cancel_event", [event, promoter])).rejects.toThrow(/provenance/i);
    expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
      .toEqual([{ status: "open" }]);
  });

  it("executes the operator identity SQL as a nonowner login with only operator privileges", async () => {
    const source = await readFile("backend/hasura/operatorSessionEnrollment.ts", "utf8");
    const sql = source.match(/const OPERATOR_IDENTITY_SQL = `([\s\S]*?)`;/)?.[1];
    expect(sql).toBeTruthy();
    const operator = await connect("test_operator_login");
    try {
      const identity = await operator.query(sql!);
      expect(identity.rows).toEqual([{
        current_role: "test_operator_login", session_role: "test_operator_login",
        rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false,
        operator_member: true, owner_member: false, elevated_member: false, unexpected_member: false,
        private_table_privileges: false, private_sequence_privileges: false, private_function_privileges: false,
      }]);
      const history = await operator.query("SELECT session_id, record_type, operation FROM harmonise_test.run_history($1)",
        [run]);
      expect(history.rows).toContainEqual({ session_id: "sess_promoter", record_type: "events", operation: "INSERT" });
      await expect(operator.query("SELECT * FROM harmonise_test.sessions")).rejects.toThrow(/permission denied/i);
      await expect(b.query("SELECT * FROM harmonise_test.run_history($1)", [run])).rejects.toThrow(/permission denied/i);
    } finally {
      await operator.end();
    }
  });

  it("rejects unowned introductions and refuses cancellation if one exists", async () => {
    const { event, slot } = await publish();
    const application = randomUUID();
    await expect(admin.query("SELECT * FROM public.apply_to_slot($1,$2,'hello',$3::json)",
      [application, slot, band])).rejects.toThrow(/enrolled session/i);
    await admin.query("ALTER TABLE public.gig_applications DISABLE TRIGGER test_provenance_applications");
    try {
      await admin.query(`INSERT INTO public.gig_applications
        (id,event_id,slot_id,band_id,band_name,status) VALUES ($1,$2,$3,'band','Band','pending')`,
      [application, event, slot]);
    } finally {
      await admin.query("ALTER TABLE public.gig_applications ENABLE TRIGGER test_provenance_applications");
    }
    await expect(call(a, "cancel_event", [event, promoter])).rejects.toThrow(/provenance/i);
    expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
      .toEqual([{ status: "open" }]);
    expect((await admin.query("SELECT status FROM public.gig_applications WHERE id=$1", [application])).rows)
      .toEqual([{ status: "pending" }]);
  });

  it("allows another enrolled session of the same account and run", async () => {
    const { event } = await publish();
    await call(b, "cancel_event", [event, auth("promoter", "promoter2")]);
    expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
      .toEqual([{ status: "cancelled" }]);
    expect((await admin.query(`SELECT DISTINCT session_id FROM harmonise_test.mutation_history
      WHERE record_type='events' AND record_id=$1 ORDER BY session_id`, [event])).rows)
      .toEqual([{ session_id: "sess_promoter" }, { session_id: "sess_promoter2" }]);
  });

  it("rejects cross-run access even for the same account", async () => {
    const { event, slot } = await publish();
    const other = auth("promoter", "other");
    await expect(call(b, "cancel_event", [event, other])).rejects.toThrow(/provenance/i);
    await expect(call(b, "request_venue", [randomUUID(), event, "venue", other]))
      .rejects.toThrow(/run|owned/i);
    await expect(call(b, "apply_to_slot", [randomUUID(), slot, "hello", auth("band", "otherband")]))
      .rejects.toThrow(/run|owned/i);
    const request = randomUUID();
    await call(a, "request_venue", [request, event, "venue", promoter]);
    await expect(call(b, "respond_to_venue_request", [request, "accept", auth("venue", "othervenue")]))
      .rejects.toThrow(/run|owned/i);
    expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
      .toEqual([{ status: "open" }]);
    expect((await admin.query("SELECT count(*)::int AS n FROM public.venue_booking_requests WHERE event_id=$1",
      [event])).rows).toEqual([{ n: 1 }]);
    expect((await admin.query("SELECT status FROM public.venue_booking_requests WHERE id=$1", [request])).rows)
      .toEqual([{ status: "pending" }]);
    expect((await admin.query("SELECT status FROM public.performance_slots WHERE id=$1", [slot])).rows)
      .toEqual([{ status: "available" }]);
  });

  it("does not allow the runtime to enroll, inspect capabilities, or impersonate another session", async () => {
    const { event } = await publish();
    await expect(b.query("SELECT * FROM harmonise_test.sessions")).rejects.toThrow(/permission denied/i);
    await expect(b.query("SELECT harmonise_test.enrol_session($1,$2,$3,now() + interval '1 hour')",
      [run, "sess_forged", "promoter"])).rejects.toThrow(/permission denied/i);
    await expect(call(b, "cancel_event", [event, auth("promoter", "band")]))
      .rejects.toThrow(/not enrolled|expired/i);
    await expect(call(b, "cancel_event", [event, auth("promoter", "forged")]))
      .rejects.toThrow(/not enrolled|expired/i);
    expect((await admin.query("SELECT status FROM public.events WHERE id=$1", [event])).rows)
      .toEqual([{ status: "open" }]);
  });

  it.each(["session", "run", "invalid capability"] as const)(
    "rejects a test operation with an expired or invalid %s", async (condition) => {
    const event = randomUUID();
    const slot = randomUUID();
    await admin.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    try {
      if (condition === "invalid capability") {
        await admin.query("SELECT set_config('harmonise_test.capability', 'invalid', true)");
      } else {
        await admin.query("SELECT harmonise_test.begin_operation($1::json)", [promoter]);
      }
      if (condition === "session") {
        await admin.query(`UPDATE harmonise_test.sessions
          SET expires_at = clock_timestamp() - interval '1 second' WHERE session_id = 'sess_promoter'`);
      } else if (condition === "run") {
        await admin.query("UPDATE harmonise_test.runs SET expires_at = clock_timestamp() - interval '1 second' WHERE id = $1", [run]);
      }
      await expect(admin.query(
        "SELECT * FROM public.publish_event($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::json)",
        [event, "Show", "Live", "2030-07-14T19:00:00Z", "London", 0, 100,
          JSON.stringify([{ id: slot, title: "Slot", genre: "Jazz", startTime: "19:30",
            durationMinutes: 45, financialTerms: { type: "no_guarantee" }, status: "available" }]), promoter],
      )).rejects.toThrow(/expired|invalid/i);
    } finally {
      await admin.query("ROLLBACK");
    }
    expect((await admin.query("SELECT id FROM public.events WHERE id=$1", [event])).rows).toEqual([]);
  });

  it("waits for an in-flight publish before closing and cleaning its run", async () => {
    await assertCompletionLock(admin);
    const isolatedRun = randomUUID();
    const isolatedSession = "sess_closing";
    const event = randomUUID();
    const slot = randomUUID();
    const unrelated = await publish();
    await admin.query("SET ROLE harmonise_test_operator");
    try {
      await admin.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
        [isolatedRun, ["promoter", "band", "venue"]]);
      await admin.query("SELECT harmonise_test.enrol_session($1, $2, 'promoter', now() + interval '1 hour')",
        [isolatedRun, isolatedSession]);
    } finally {
      await admin.query("RESET ROLE");
    }
    await b.query("SET ROLE harmonise_test_operator");
    await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await b.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    let closing: Promise<pg.QueryResult> | undefined;
    try {
      await call(a, "publish_event", [event, "Run-owned", "Live", "2030-07-14T19:00:00Z",
        "London", 0, 100, JSON.stringify([{ id: slot, title: "Slot", genre: "Jazz",
          startTime: "19:30", durationMinutes: 45, financialTerms: { type: "no_guarantee" },
          status: "available" }]), auth("promoter", "closing")]);
      closing = b.query("SELECT harmonise_test.complete_run($1)", [isolatedRun]);
      const outcome = closing.then(() => ({ error: undefined }), (error: unknown) => ({ error }));
      await waitBlocked(b, a);
      await a.query("COMMIT");
      const result = await outcome;
      if (result.error) throw result.error;
      await b.query("COMMIT");
      await b.query("SELECT harmonise_test.cleanup_run($1)", [isolatedRun]);
      expect((await admin.query("SELECT id FROM public.events WHERE id=$1", [event])).rows).toEqual([]);
      expect((await admin.query("SELECT id FROM public.events WHERE id=$1", [unrelated.event])).rows)
        .toEqual([{ id: unrelated.event }]);
      await expect(call(a, "cancel_event", [unrelated.event, auth("promoter", "closing")]))
        .rejects.toThrow(/not enrolled|expired/i);
    } finally {
      await a.query("ROLLBACK");
      if (closing) await closing.catch(() => undefined);
      await b.query("ROLLBACK");
      await b.query("SET ROLE harmonise_test_runtime");
    }
  });

  it("rejects a publish that waits for run closure to commit", async () => {
    const isolatedRun = randomUUID();
    const event = randomUUID();
    const slot = randomUUID();
    await admin.query("SET ROLE harmonise_test_operator");
    try {
      await admin.query("SELECT harmonise_test.create_run($1, now() + interval '1 hour', $2::text[])",
        [isolatedRun, ["promoter", "band", "venue"]]);
      await admin.query("SELECT harmonise_test.enrol_session($1, 'sess_closed', 'promoter', now() + interval '1 hour')",
        [isolatedRun]);
    } finally {
      await admin.query("RESET ROLE");
    }
    await a.query("SET ROLE harmonise_test_operator");
    await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    await b.query("BEGIN ISOLATION LEVEL READ COMMITTED");
    let publishing: Promise<pg.QueryResult> | undefined;
    try {
      await a.query("SELECT harmonise_test.complete_run($1)", [isolatedRun]);
      publishing = call(b, "publish_event", [event, "Too late", "Live", "2030-07-14T19:00:00Z",
        "London", 0, 100, JSON.stringify([{ id: slot, title: "Slot", genre: "Jazz",
          startTime: "19:30", durationMinutes: 45, financialTerms: { type: "no_guarantee" },
          status: "available" }]), auth("promoter", "closed")]);
      const outcome = publishing.then(() => ({ error: undefined }), (error: unknown) => ({ error }));
      await waitBlocked(b, a);
      await a.query("COMMIT");
      const result = await outcome;
      expect(result.error).toBeInstanceOf(Error);
      expect(String(result.error)).toMatch(/not enrolled|expired/i);
      await b.query("ROLLBACK");
      expect((await admin.query("SELECT id FROM public.events WHERE id=$1", [event])).rows).toEqual([]);
    } finally {
      await a.query("ROLLBACK");
      if (publishing) await publishing.catch(() => undefined);
      await b.query("ROLLBACK");
      await a.query("SET ROLE harmonise_test_runtime");
    }
  });
});
