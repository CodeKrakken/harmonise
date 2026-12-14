# Disposable account/profile fixtures: cleanup

This procedure targets the existing shared test branch and does not authorize
marketplace fixture cleanup. Live marketplace preparation is described in
[disposable-live.md](disposable-live.md); its runner remains disabled.

Implementation only: obtain separate approval before any service call, SQL phase
or deletion. Do not use the browser teardown or the restricted runtime credential.
This procedure never switches Hasura or changes application grants/metadata.

## Preconditions

- Complete the [creation preflight](create.md#preflight-and-abort-conditions).
  Preserve the exact private ledger and pre-run protected-user baseline.
- Verify independent `neondb_owner` access and the exact six fresh Clerk IDs.
  Require a complete, operator-attested baseline and run-specific emails.
- Stop fixture clients and automation; account/profile writes, Clerk lifecycle
  webhooks and non-FK reservation-email writes must be quiesced through final
  verification. Allow issued JWTs to expire or establish equivalent isolation.
- Read-only inspect deployed Hasura metadata for unexpected event triggers.
  SQL cannot inspect Hasura or Clerk remote configuration.
- Inspect live schema before approval. Expected tables have no RLS, custom
  triggers or rules. SQL rechecks these and holds table locks against schema
  changes while operating. No other administrator may change schema/configuration
  during the run.
- Use a trusted psql **16+** client supporting `\getenv` and `\ir`. Do not use the
  SQL Editor: these are psql templates, not SQL Editor parameter syntax.

## What the SQL enforces

[fixtures.psql](fixtures.psql) starts one transaction with bounded timeouts.
[assert-target.sql](assert-target.sql) requires both current/session roles
`neondb_owner`, database `neondb`, and Neon project/branch settings matching
`snowy-frog-04228173` / `br-shy-flower-bjkkupp1`. Missing identity settings abort.
The checks run before creating session-local temporary ledger storage.

[fixture-procedure.sql](fixture-procedure.sql) requires:

- Six unique Clerk IDs, six unique run-specific emails, and exactly one of each
  account-type/state combination. The ledger template intentionally fails.
- A nonempty approval reference, captured baseline and truthful lifecycle flags.
  Every fixture must be disjoint from protected IDs and case-insensitive emails.
- No matching email assigned to another database account or profile contact.
- Locks on exactly the fixture root/profile/detail rows, acquired root-first.
  Account/profile table locks protect the inspected schema but do not prevent
  normal reads. Lock conflicts/timeouts fail, not terminate other sessions.
- All catalog-discovered incoming foreign keys are inspected, including composite
  keys and additional/new dependencies. Before reading dependency rows, every
  incoming-FK child of all six scoped tables is locked against RLS changes and
  checked for enabled or forced RLS. Either condition aborts with the exact child
  schema/table, even if the owner could bypass its policies. References from rows
  outside the five deletion sets abort, including CASCADE references.
- No matching `venue_availability.venue_id`, and no case-insensitive matching
  `ticket_reservations.attendee_email`.
- In cleanup mode, all accounts have the ledger ID, email, type and run-specific
  name. Profile/detail presence and types must exactly match the intended state;
  full profiles must retain the ledger contact email.

The baseline cannot be proven complete from a JSON document. The operator must
establish it **before creating users**. Deliberately falsified ledgers, arbitrary
concurrent administrator activity, or unknown external integrations are not
made safe by this template.

### Known dependencies checked

| Child reference | Referenced fixture row | Policy |
|---|---|---|
| profiles.id and (id, account_type) | user_accounts | Explicitly delete expected fixture children first |
| Each detail table's profile_id and (profile_id, account_type) | profiles | Explicitly delete expected fixture children first |
| venue_availability.venue_id | venue_profiles | Abort, including though FK is CASCADE |
| events.promoter_id | promoter_profiles | Abort |
| gig_applications.band_id | band_profiles | Abort |
| confirmed_bookings.band_id / promoter_id | band/promoter profiles | Abort |
| reviews.reviewer_id / reviewee_id | profiles | Abort |
| ticketing_grants.profile_id | profiles | Abort |
| venue_booking_requests.venue_id | venue_profiles | Abort |
| ticket_reservations.attendee_email | Ledger email; not an FK | Abort |
| Another account's email or profile's contact_email | Ledger email; case-insensitive | Abort |

Do not delete bookings, applications, reviews, reservations, availability or other
dependent records to make cleanup pass. Do not disable triggers or constraints.

## Manual psql invocation

**Do not run now.** First approve the concrete ledger, baseline, schema and
maintenance window. The commands below have not been executed.

Configure an exact-host entry in a private `PGPASSFILE` (mode `0600`) or an
approved equivalent. Do not place the password in arguments, environment URLs,
repository files, shell history or terminal output. Check libpq logging settings
and disable shell tracing. Populated ledgers contain private identifiers; protect
their files, process environment and any database/client logs accordingly.

In a private shell, replace `/ABSOLUTE/PRIVATE/PATH/ledger.json` and export the
JSON only to the child process, not its arguments. The repository location is
assumed below:

```sh
cd /home/pea/code/harmonise
HARMONISE_FIXTURE_LEDGER_JSON="$(cat /ABSOLUTE/PRIVATE/PATH/ledger.json)" \
HARMONISE_FIXTURE_MODE=preflight \
env -u PGHOSTADDR -u PGSERVICE -u PGOPTIONS \
psql -X --no-password \
  'host=ep-calm-block-bjb0kh11-pooler.c-3.eu-west-2.aws.neon.tech port=5432 dbname=neondb user=neondb_owner sslmode=verify-full' \
  --file=docs/test-fixtures/fixtures.psql
```

Use a **new psql process** with the same command for each phase, changing only
`HARMONISE_FIXTURE_MODE`:

| Mode | When | Behaviour |
|---|---|---|
| `preflight` | After recording fresh Clerk IDs, before GraphQL provisioning | Requires zero database fixture rows and zero dependencies |
| `cleanup` | After the complete expected footprint exists | Validates, deletes exact expected IDs, checks absence, commits |
| `verify` | Fresh connection immediately after cleanup, and after Clerk deletion | Requires zero remaining fixture rows and dependencies |

JSON is loaded using psql `\getenv` and interpolated as **SQL-quoted literals**
(`:'fixture_ledger'`), never raw SQL or `\gexec`. All dynamic SQL inside the
procedure binds IDs/emails with `USING`; catalog identifiers use `%I`. Temporary
ledger storage disappears at commit/disconnect. Preflight/verify create only
session-local temporary storage and locks; they do not modify application rows.
Do not add psql echo/debug options, `--single-transaction`, automatic retry,
connection overrides or piped output that masks the exit status.

## Cleanup and verification gates

1. Record the expected per-ID inventory using the ledger and owner reads. Confirm
   the original protected users are not included. Do not change the ledger to
   explain away unexpected or partially provisioned rows.
2. Run `cleanup`. Within its transaction, the procedure locks and rechecks rows
   and dependencies, then explicitly deletes:

   ```text
   band_profiles -> promoter_profiles -> venue_profiles -> profiles -> user_accounts
   ```

   It checks the complete sorted `RETURNING` ID set after each deletion, then
   requires zero rows in all six scoped tables. It does not depend on cascades.
3. On any failure, psql exits nonzero; the open connection closes and PostgreSQL
   rolls back the transaction. If an operator keeps a manual session open after
   an error, explicitly `ROLLBACK` and disconnect. Never bypass a failed check.
4. A network error during COMMIT is ambiguous. Use a fresh owner connection,
   verify target identity and inspect all six fixtures before deciding what
   happened. Do not automatically retry cleanup. After a successful cleanup,
   rerunning cleanup intentionally fails its expected-footprint checks; use
   `verify` instead.
5. Run `verify` through a **fresh connection**, and require exit status zero.
   Preserve a protected record of the run, phase and outcome, not credentials.
   COMMIT cannot be undone by ROLLBACK; no automated recreation is provided.
6. Only after independent post-commit verification may an authorized Development
   operator delete the corresponding Clerk users. Re-read each exact ledger ID,
   check the instance, email and pre-run baseline, then use:

   ```text
   DELETE https://api.clerk.com/v1/users/<exact ledger Clerk ID>
   Authorization: Bearer <verified Development administrative key>
   ```

   The project's existing administrative transport is in
   [registration.live.spec.ts](../../frontend/e2e-live/registration.live.spec.ts).
   Do **not** run its teardown; it omits database verification. No additional SDK
   is needed. An authorized Development dashboard operator may perform the same
   exact-ID deletion.
7. Verify each exact ID is absent with authenticated Clerk `GET /v1/users/<id>`
   returning the documented not-found result, while confirming administrative
   access still works. Authentication errors/timeouts are not absence. Inspect
   state before retrying an ambiguous deletion.
8. Run SQL `verify` once more through another fresh owner connection after any
   relevant webhook deliveries have settled. If webhook processing cannot be
   bounded or inspected, report final verification as incomplete.

If SQL cleanup/verification fails, retain Clerk users and ledger. If Clerk
deletion or final SQL verification fails, retain the ledger, stop and investigate;
do not remove unexpected data or other users.

## Unverified until manual preflight/execution

- Current deployed schema, Hasura metadata, source identity and permissions:
  no external inspection was performed during this implementation.
- Clerk instance settings, administrative access, baseline completeness,
  lifecycle integrations and session/token creation availability.
- Local psql availability/version, private password-file setup and owner login
  through the pinned pooled host.
- Live lock behaviour, GraphQL transaction outcomes, PostgreSQL cleanup and Clerk
  deletion. Offline tests do not establish any external success.
- Recovery of interrupted/partially provisioned or intentionally modified
  fixtures requires a separate inspected plan; this routine fails closed.

Offline tests are in
[disposableFixtures.test.ts](../../backend/hasura/disposableFixtures.test.ts).
They use only the existing in-memory PGlite dependency, with no network calls,
credentials or environment-file reads. They exercise the SQL validation/deletion
body against synthetic local rows, not Neon or Clerk, including RLS-child rejection
and full row-value restoration after a constraint failure following a deletion.
They do not prove psql
interpolation, pooled-session or concurrent-session behaviour. They were added
without running the procedures. To run these tests manually:

```sh
npm test -- backend/hasura/disposableFixtures.test.ts
```

**Next action:** review these templates and authorize a read-only, secret-safe
preflight of the deployed schema/metadata, Clerk lifecycle integrations and
operator access. User/record creation and deletion still require separate approval.
