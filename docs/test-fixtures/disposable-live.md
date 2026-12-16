# Disposable marketplace live-test report and preparation log

## Final live verification - 2026-12-16

**Milestone 6 completed against the isolated test environment.** Production was
not accessed or changed.

- Reused the existing `harmonise-test` Hasura project and its `default`
  PostgreSQL source. The source already targeted the approved Neon runtime, so
  no source cutover was necessary. No additional Hasura project was created.
- Verified the Neon target as project `snowy-frog-04228173`, branch
  `br-shy-flower-bjkkupp1`, database `neondb`. Migration-owner, restricted
  runtime and restricted operator responsibilities remained separate; the
  runtime and operator privileges were checked against PostgreSQL.
- Deployed and verified the test-only JWT claims map on the existing test
  Hasura project. It retains the Clerk Development issuer and JWKS URL, maps
  the nested Hasura allowed/default-role and user-ID claims, and maps signed
  top-level `sid` to `x-hasura-session-id`. The empty session-ID default
  preserves legacy `hasura` template-token reads; test writes still require an
  active database enrollment. Standard Clerk session tokens and legacy
  template tokens were accepted, and each account remained isolated to its own
  account row.
- Independently verified and enrolled fresh, non-impersonated Clerk
  Development sessions for the existing band, promoter and venue accounts.
  Database readback confirmed each run/session/user binding. The session IDs
  and run ID remain only in the private test environment file; all three
  bindings are now expired.
- Applied the reviewed run-scoped reconciliation and cleanup migration.
  Runtime and operator privilege boundaries were verified. The final live run
  recorded 19 run-owned provenance records, with 19 inserts, 18 updates and
  19 deletes in mutation history. Operator reconciliation returned zero
  issues, all enrolled bindings were expired, and lifecycle snapshot comparison
  confirmed cleanup preserved the pre-run application data.
- The final guarded live command,
  `HARMONISE_LIVE_CONFIRMATION=YES_ISOLATED_ONLY npm run test:live`, passed
  **12 tests across 2 files**, covering band/promoter/venue access, event
  editing and completion, application acceptance and decline, venue requests
  and availability, cross-account restrictions, cancellation history, and
  both event-first cancellation/application race orderings.
- A first run of the added availability case exposed that Hasura represents a
  PostgreSQL `date[]` input as a string scalar. The store now sends the
  validated dates as a PostgreSQL array literal; the store tests, build, and
  complete live suite passed after that fix.
- Offline checks: focused guard/provenance tests **52 passed**;
  `backend/hasura/eventBookingStore.test.ts` **72 passed**; `npm run build`
  passed TypeScript and the Vite build. Existing dependency directive and
  bundle-size warnings remain.

The test database source was already connected to the approved restricted
runtime role, so only the test project's JWT configuration and reviewed
test-only database migration/grants were required; production and production
credentials were not used.

## Historical preparation log

The dated assessments below are retained as an audit trail of earlier states.
Their blockers and “not yet verified” statements describe those earlier
attempts and are superseded by the final verification above.

## Hasura claims-map compatibility - 2026-12-16

Updated the existing `harmonise-test` Hasura Cloud project's
`HASURA_GRAPHQL_JWT_SECRET` in place. The deployed configuration now maps the
existing nested Clerk Hasura role/user claims and maps the signed top-level
`sid` claim to `x-hasura-session-id`. The session claim has an empty default so
legacy Clerk `hasura` template tokens, which do not contain `sid`, remain
accepted for existing application reads; the database's enrolled-session
check rejects that empty value for test-only writes. The existing Clerk JWKS
URL and issuer are retained. The original source and production projects were
not changed.

Verified the deployed config through the test endpoint's `/v1alpha1/config`.
Fresh standard session tokens and legacy `hasura` template tokens for the band,
promoter, and venue each read only their own existing account through
`harmonise-test.hasura.app`. This confirms JWT compatibility and account
isolation, but not PostgreSQL session-claim propagation.

The currently saved Clerk sessions are already bound to the previously closed
database run. Operator readback confirms their bindings are expired, and that
run has no mutation history, no provenance records, and no reconciliation
issues. Those session IDs cannot be enrolled again because the database
enforces session-ID uniqueness. The next enrollment and database propagation
probe therefore require three new Clerk sessions; do not reuse the saved IDs.
Marketplace writes and source cutover remain blocked until a fresh run passes
enrollment, provenance, cleanup, and the guarded live suites.

## Actual verification continuation - 2026-12-16

### Fresh-session enrollment and propagation gate

The band, promoter and venue each completed a fresh, non-impersonated Clerk
Development sign-in. Clerk's Backend API independently confirmed all three
sessions, identities and token claims. The existing test Hasura accepted each
token and denied cross-account reads. The trusted operator workflow verified
the Neon project/branch/database and restricted operator role, created a new
baseline-captured run, and enrolled each verified session. The run ID and
session IDs are held only in the private test environment file.

A controlled `test_publish_event` mutation was attempted using the enrolled
promoter session to verify that Hasura propagates session identity into the
PostgreSQL function argument. Hasura returned a database query error, so the
required session-to-database claim propagation has **not** been demonstrated.
No event, slot, provenance record or mutation history was created by the
failed transaction. Read-only reconciliation found no issues. The empty run
was completed and its guarded cleanup function ran successfully; existing
counts remained events 4, slots 4, applications 2, bookings 2, venue requests
4, and venue availability 0. No session was enrolled into the closed run again.

The current Hasura JWT configuration reads Hasura claims from the
`https://hasura.io/jwt/claims` namespace. Clerk session JWTs expose their
session ID as the standard top-level `sid` claim, but the saved Clerk
session-token customization cannot derive `{{session.id}}` (Clerk documents
that shortcode as unavailable). Hasura's current namespace-only configuration
therefore does not provide the trusted `x-hasura-session-id` variable required
by the database enrollment functions. Resolving this requires a reviewed
Hasura JWT `claims_map` that maps the existing nested role/user claims and
top-level `sid`, followed by verification that both the existing custom
`hasura` template clients and Clerk session tokens continue to work. The
Hasura Cloud project settings require an authenticated Cloud account; that
dashboard currently presents a login page. Until configuration and both token
classes are verified, do not attempt marketplace writes, disable the live
guard, or switch the test source.

The existing test Hasura project is accessible and remains unchanged. An
admin-authenticated metadata export returned HTTP 200 and showed exactly one
PostgreSQL source named `default`, connected by `HARMONISE_TEST_DATABASE_URL`.
An authenticated read-only SQL identity check returned `neondb`,
`harmonise_test_runtime`, Neon project `snowy-frog-04228173`, and Neon branch
`br-shy-flower-bjkkupp1`. The runtime role is not a superuser, role creator,
database creator or RLS-bypass role. The three established account rows are
present and there is exactly one band, one promoter and one venue account.
This confirms that the existing test project can currently be inspected and
is already connected to the approved Neon test target.

The existing project uses its original JWT configuration and has not been cut
over. The deployed Hasura config endpoint reports version
`v2.51.10-cloud.1`, a JWT claims namespace of
`https://hasura.io/jwt/claims`, JSON format, and no claims map. It does not
reveal the configured issuer or JWKS URL. The deployed metadata now includes
the 11 reviewed test-only marketplace functions, with `user` permissions and
the `hasura_session` argument configuration. This preserves the existing
claims namespace and does not establish that standard Clerk session tokens
are accepted.

The three existing Clerk Development sessions were active and bound to their
expected account IDs when checked. Their existing `hasura` JWT template tokens
were accepted by the current Hasura endpoint and returned only their matching
account. The template currently includes user ID and role claims but no session
ID. Standard Clerk session tokens were rejected with `jwt-invalid-claims`.
Therefore, replacing the current Hasura claims namespace would break the
existing clients. An attempted `{{session.id}}` addition to the custom JWT
template was issued literally, not expanded; the template was restored and
verified. Clerk custom JWT templates cannot provide session-bound claims. The
supported Development **session token** customization now adds the existing
Hasura claims namespace with a `user`-only role and `{{user.id}}`; Clerk
session tokens supply the standard `sid` and `sub` claims.

After saving that setting, freshly minted tokens for the three previously
verified sessions contained the expected Hasura claims and were accepted by
the existing Hasura endpoint. Each account could read its own account row and
could not read another fixture account's row. The original Hasura JWT settings
and existing template remain unchanged. These sessions are already recorded
in the old run and must not be re-enrolled. PostgreSQL `hasura_session`
argument propagation, fresh session enrollment and a test-source switch have
not been completed.

After the Development session-token customization, the band account completed
a fresh, non-impersonated sign-in and email device verification. Clerk's
Backend API confirmed the new active session belongs to the expected band
user; its signed token had the expected `iss`, `sub`, `sid`, and Hasura claims.
The existing test Hasura accepted that token and denied a cross-account read.
The new session ID is stored only in the private `frontend/.env.test.local`;
it has not been enrolled. The app's browser-side token request reported a
network-change error and remained on its verification view, despite the
independently verified active session. No new active promoter or venue session
was found at the subsequent check.

The run-scoped reconciliation and cleanup migration was applied to the
verified test database in a transaction. The old run, which lacks the required
migration-time baseline, was rejected for reconciliation/cleanup. A new
baseline-captured empty run reconciled with no issues, completed, and cleaned
up successfully; post-cleanup reconciliation remained clean. Counts for
pre-existing events (4), slots (4), applications (2), bookings (2), venue
requests (4), and venue availability (0) were unchanged. This verifies the
empty-run cleanup path only; it does not prove cleanup of run-created
marketplace records or substitute for live workflow tests.

The restricted `harmonise_test_operator_login` connection was verified
directly against the approved Neon project: it is a member of the operator
role, not the owner, has no elevated role flags, and has no direct private
schema table, sequence or function privileges. Runtime cannot execute the
operator enrollment functions.

`NEON_DISPOSABLE_OWNER_DATABASE_URL` was loaded from the private
`frontend/.env.test.local` without printing or copying it. The TLS-verified
connection was confirmed against Neon project `snowy-frog-04228173`, branch
`br-shy-flower-bjkkupp1`, database `neondb`, as `neondb_owner`. The cleanup
migration is deployed there. No role grant, Hasura source reconfiguration,
fresh session enrollment, marketplace mutation or source switch was performed.
Only the separate baseline-captured empty-run cleanup check described above
was performed; the live marketplace guard remains enabled.

Focused offline provenance and enrollment tests: 145 passed, 22 skipped. These
tests do not substitute for live deployment verification.

## Earlier Milestone 6 assessment - 2026-12-16 (superseded)

**Not complete.** The newly supplied owner credential connected read-only through
the Neon provider-reported pooled endpoint, with TLS certificate verification.
The control plane reported the approved project, branch and database; the
connected database and non-runtime login matched expectations, and the login
reported database ownership and role-creation privileges. PostgreSQL custom
settings also matched, but do not independently prove branch identity. The
connection-binding and disposable isolation gates remain unresolved.

The database has the session-provenance schema and an expired run with three
expired session enrollments and no provenance records. The cleanup migration
is not deployed. Its local version now refuses reconciliation and cleanup for
runs created before its starting-baseline trigger: a snapshot taken later
cannot establish what existed when such a run began. Those historical runs
require manual investigation; they are not made cleanup-eligible by the
migration. Newly created runs capture their baseline before use.

The existing Hasura test project accepted read-only configuration and metadata
requests. It uses the existing JSON claims namespace, has one default PostgreSQL
source, and has no tracked test-only functions. Its issuer, JWKS and database
session-claim propagation remain unverified. Replacing namespace extraction
with the reviewed session-token claims map could break existing template-token
clients, so the existing project's JWT configuration and source were not
changed. This does not establish that a compatible single-project configuration
is impossible.

The Clerk Backend API returned HTTP 403 with the client-signature block on this
machine. Fresh sessions and their instance identity could not be verified or
enrolled. The operator connection and active-run inputs are not configured;
the existing operator logins have not been independently verified as
restricted. The live guard and marketplace provenance gate remain in place.
No migration, role or metadata change, session enrollment, live test or source
switch was performed.

Offline verification: 1,317 tests passed and 25 skipped in the regular suite;
186 focused tests passed with local PostgreSQL enabled, including concurrency
and cleanup tests. Web build and native typecheck passed. These checks do not
prove live isolation or authorize a deployment.

## Previous deployment record - existing run

The verified Neon target remains the isolated test project
`snowy-frog-04228173`, branch `br-shy-flower-bjkkupp1`, database `neondb`.
The session-provenance migration (`1796640000000_session_provenance`) was
applied there, and the trusted operator workflow enrolled the three existing
Clerk Development sessions. Database readback verified their run/account
bindings. No production project or database was accessed.

Run reconciliation and cleanup are now implemented in the follow-up
`1796650000000_verified_run_cleanup` migration. It verifies account, session,
record and parent relationships, refuses cleanup on mismatched or unmarked
records, and deletes only records carrying the completed run's private cleanup
capability. It retains provenance as deletion history and records delete
operations. Focused PGlite regression tests cover successful run-scoped cleanup,
preservation of pre-existing and other-run events, and aborting cleanup when an
unmarked child exists. The migration and those tests have **not** been applied
or run against the live Neon database.
The focused local run completed with 144 tests passed and 22 skipped; the
local-PostgreSQL-only suite was skipped because its explicit PostgreSQL binary
configuration was unavailable.

The configured `HARMONISE_TEST_DATABASE_URL` was identity-checked against the
Neon API and connects as `harmonise_test_runtime`, not the migration owner.
It was not used for schema changes. The separate `DATABASE_URL` in the
non-test environment file was not inspected or used because its project
identity is not verified as the authorized test project. The migration-owner
connection for the verified test project is therefore still required before
the cleanup migration can be deployed.

The separate Hasura Cloud project `firm-cricket-15` still has no configured
database source or accessible admin credential. Its version endpoint currently
responds HTTP 200; an unauthenticated metadata export is rejected in JWT
authentication mode, and no authorized metadata operation was available. The
original test Hasura source remains unchanged. Consequently, PostgreSQL
session-claim propagation, live marketplace workflows, cross-account
isolation, cancellation and concurrency tests, live reconciliation/cleanup,
and the conditional source switch remain unverified and were not performed.
The live guard remains enabled. Milestone 6 is **not complete**.

**Not ready for live use.** The live runners and opt-in integration probes fail
closed. Neon branch and Clerk instance, user-list and fixture readers and a
disabled Hasura source probe are implemented but are not connected to the
suites; actual infrastructure verification remains incomplete.
The general mutation journal is not connected to the suites. Gated backend and
browser Clerk creation interfaces are implemented; the registration suite uses
the latter but cannot execute while the live guards remain in place. Offline
tests do not inspect a live service or prove isolation. Do not remove the gates
merely because their unit tests pass. No infrastructure, account or data deletion
is automated here.

## Isolated Hasura project - 2026-12-15

A separate Hasura Cloud Free project, `firm-cricket-15`
(`ca74452b-4ce2-482c-82d7-052d6ee03e7e`), was created in Europe (London):
`https://firm-cricket-15.hasura.app/v1/graphql`. It has no application source
connected. Its admin API rejected unauthenticated metadata access. Cloud
reports its metadata store as provider-managed; its actual identity and
separation from other stores have not been independently established.

The project's JWT environment configuration matches
[`jwt-config.json`](../../hasura/test-only/jwt-config.json). Real signed
session tokens from all three existing accounts were accepted by the new
endpoint; their existing `hasura` template tokens were still accepted by
`harmonise-test`. The new endpoint rejected the template token without `sid`
and rejected an `admin` role override. These probes did not establish
session-claim propagation to PostgreSQL, metadata permissions or enrollment.
The existing project's JWT configuration and source were not changed.
The new project's console subsequently displayed an infrastructure issue and
the Cloud login session expired. No admin credential or authenticated metadata
access for that project is available, so no database source, schema or metadata
could be deployed or verified.

The test-only migration now rejects an expired or invalid test capability
instead of treating it as an ordinary unmarked operation. Local PostgreSQL
regressions cover session and run expiry after authorization. This updated
migration has not been applied to any live database.

## Milestone 6 continuation - 2026-12-15

The Neon API's read-only branch listing for project
`snowy-frog-04228173` identified `br-shy-flower-bjkkupp1` as the **primary**
branch, named `production`. No database connection was made. This contradicts
the assumption that this is a disposable test branch; it is not an approved
target for migration, enrollment or tests. No Neon branches or projects were
created.

The configured environment files currently contain no migration-owner
`DATABASE_URL`, operator database URL, Hasura secret for the new project, or
active-run configuration. The running isolated Hasura project has no database
source. Its Cloud console reports an infrastructure issue and the authenticated
Cloud session is no longer available. Its managed metadata-store identity
cannot be independently read from the available provider evidence.

The existing isolated project JWT setting did verify signed Clerk session
tokens, and negative probes rejected a token without the required session
claim and a forbidden role override. This does not substitute for verifying
the session claims in a database-backed source. The existing
`harmonise-test.hasura.app` configuration and endpoint were left unchanged.
No migration or metadata was applied to any running Hasura or database;
no role was created, no session was enrolled, no marketplace test was run and
no source cutover occurred. Production data and application configuration
were not modified.

Local checks after the migration expiry guard change: 1,313 offline tests
passed, 24 skipped; 35 focused provenance, schema, metadata and PostgreSQL
concurrency tests passed; native typecheck and web build passed. These do not
constitute live Milestone 6 verification.

## Minimal existing-account assessment for Milestone 6

**Assessment date:** 2026-12-14

**Verdict: NOT SAFE — do not proceed with the existing live suites or test
accounts.** This is a focused read-only assessment, not approval to enable or
run live tests.

### Live deployment attempt - 2026-12-14

Read-only identity checks confirmed the Hasura test source is `neondb`,
runtime role `harmonise_test_runtime`, Neon project `snowy-frog-04228173`, and
Neon branch `br-shy-flower-bjkkupp1`. The Clerk Development publishable domain
and JWKS domain are `mighty-sparrow-6930.clerk.accounts.dev`.

The reviewed test-only migration was **not applied**. The database source has
no `harmonise_test_operator` role, and its `harmonise_test_runtime` login
lacks `CREATEROLE`, so the runtime source cannot create the separately
privileged role required by the migration. The deployed Clerk secret was
rejected by the Clerk Backend API with HTTP 403, preventing exact account or
session verification. The live JWT configuration requires external test-project
deployment to map `sid` and `sub` securely. The live suite guard remains
enabled and no live marketplace mutation, Clerk session enrollment or Clerk
account change occurred.

### Existing test accounts verified from the deployed database

These account and profile IDs were returned by an admin-authenticated read-only
Hasura `run_sql` query against source `default`.

| Role | Account ID | Profile ID |
| --- | --- | --- |
| Band | `user_3NCFaE9CfjuK2zfTFxlk1DM4yWd` | `user_3NCFaE9CfjuK2zfTFxlk1DM4yWd` |
| Promoter | `user_3NCHELukSMVhUMljqjxzWVcOUck` | `user_3NCHELukSMVhUMljqjxzWVcOUck` |
| Venue | `user_3NCHYu2ESwFuPGbXeAV9OX45xGl` | `user_3NCHYu2ESwFuPGbXeAV9OX45xGl` |

This proves the deployed account/profile rows and role types. It does not
independently prove their Clerk instance provenance because `CLERK_SECRET_KEY`
and test account email variables were not available for a protected-identity
inventory.

### Read-only source and role verification

The Hasura source was queried through `run_sql` with `read_only: true`.
It reported `current_user` and `session_user` as
`harmonise_test_runtime`, database `neondb`, Neon project
`snowy-frog-04228173` and branch `br-shy-flower-bjkkupp1`. The deployed
Hasura metadata has one `default` PostgreSQL source and its authentication
configuration has the admin secret and JWT configured.

The runtime role is not a superuser, role creator, database creator or
RLS-bypass role. It can log in but is not the owner role. Catalog inspection
confirmed effective `EXECUTE` for the native marketplace functions:
`publish_event`, `edit_event`, `complete_event`, `cancel_event`,
`apply_to_slot`, `invite_application`, `respond_to_invitation`,
`save_venue_availability`, `request_venue` and
`respond_to_venue_request`. Deployed Hasura `user` metadata includes select
permissions for events, performance slots, applications, confirmed bookings,
venue availability and venue booking requests.

The direct PostgreSQL catalog showed that some marketplace tables and
write-sensitive table operations do not have direct runtime table privileges;
native reads and mutations also depend on the granted functions and Hasura
permissions. This is insufficient evidence to declare all native marketplace
operations operational. **No behavioral mutation or live native journey was
executed.**

Production credentials and production database connections were not used.
The observed source target was the specified test project and branch.

### Existing marketplace records

Read-only inventory found records belonging to the three account IDs:

| Record type | Count | Existing account ownership |
| --- | ---: | --- |
| Events | 4 | Promoter `user_3NCHELukSMVhUMljqjxzWVcOUck` |
| Applications | 2 | Band `user_3NCFaE9CfjuK2zfTFxlk1DM4yWd` |
| Confirmed-booking history | 2 | Band/promoter above |
| Venue requests | 4 | Promoter above and venue `user_3NCHYu2ESwFuPGbXeAV9OX45xGl` |
| Venue availability | 0 | No existing availability row |

The existing event IDs are `11317145-d162-4b99-9a07-2678a91f8232`,
`1b72537c-01d3-4f62-afe2-cb735e066e43`,
`47bcd948-6339-43cf-9f9a-9ef6278abd1c`, and
`483d28f9-3d8a-4803-b8b3-00e48631cb4d`. Existing applications,
confirmed bookings and venue requests use separate IDs and are also retained
as test history.

The native adapter can create random-ID events and slot/application/request
IDs, so isolated records may be possible in principle. This assessment does
not prove database emptiness, record isolation or that creation will not
interact with protected records. The live suite currently uses the existing
accounts and does not have a run-owned ledger or complete cleanup.

### Concrete suite risks

- `liveBackend.live.ts` overwrites the three existing profiles with fixed test
  descriptions and role-specific fields. It may provision missing accounts,
  creates and revokes Clerk sessions, and contains a broad
  `delete_user_accounts(where: {})` negative probe. It has no profile
  restoration or account cleanup.
- `marketplaceCancellation.live.ts` creates events, slots, applications,
  invitations, bookings and venue requests using the three existing accounts,
  retains history, cancels created events, and uses direct owner-connection SQL
  for drafts and concurrency tests. It has no complete mutation journal or
  cleanup. Interrupted or failed mutations can leave records.
- `registration.live.spec.ts` creates a fourth Clerk band account and may
  provision database/profile rows. Its teardown deletes the account only after
  lookup and does not verify database absence before Clerk deletion.

All live entry points remain disabled by
`refuseUnpreparedLiveTests()` in `backend/hasura/isolatedTestGuard.ts`.
The marketplace suite also requires a private disposable ledger and
`connectVerifiedDatabase()`, which currently refuses execution. No live suite
was run.

### Minimum conditions before reconsideration

1. Do not use the existing test accounts or this shared test database for
   live Milestone 6 journeys.
2. Prepare an independently proven disposable branch/database and separate
   Hasura instance/metadata store; remove the existing-account profile
   overwrite and broad account deletion probes or replace them with a
   run-owned fixture set.
3. Complete a protected-user and Clerk identity baseline for the proposed
   identities, including account and profile IDs.
4. Verify database effective privileges and behavioral read/mutation operations
   for the restricted runtime role, including direct GraphQL reads and all
   native marketplace functions.
5. Add a complete mutation journal and exact-ID cleanup/reconciliation for
   events, slots, applications, bookings, venue requests and sessions before
   enabling a runner.

## Existing-account integration safety preparation

The existing marketplace live suite has been narrowed to prevent persistent
account or profile mutation:

- Existing profiles are not read for modification or rewritten. Profile-edit
  live tests were removed.
- Account provisioning was removed from the live account/profile suite.
- Broad `delete_user_accounts(where: {})` and cross-account account/profile
  mutation probes were removed.
- The registration browser suite no longer creates Clerk users or account
  rows. Its file remains behind the unconditional live guard.
- The marketplace suite no longer opens owner-level PostgreSQL connections,
  inserts drafts, executes cancellation transactions directly, or runs direct
  lock/concurrency SQL. It uses the existing restricted GraphQL runtime
  connection for marketplace operations.
- Marketplace fixture IDs are generated for the current run, but the
  in-memory record set and cleanup planner do not independently prove
  ownership. Nonempty cleanup plans are refused, and automatic cleanup is
  disabled and reports incomplete cleanup.
- The suite does not delete application, booking or venue-request history and
  does not attempt broad database or account cleanup.

This preparation is not sufficient to authorize execution. The existing
accounts and records are still outside a disposable fixture baseline, the
live guard remains enabled, no run-owned database branch is established, and
the no-delete backend gap means cancellation is the only non-destructive
logical cleanup currently available. No live suite is enabled or has been run.

## Marketplace mutation journaling and reconciliation

The marketplace live suite uses `journalMarketplaceMutation` for each
Hasura-backed mutation. It records intent before a mutation and records IDs,
dependencies and outcomes after the callback returns. These entries are not
yet authoritative proof of provider-generated ownership: callers supply both
the mutation and the record observations, and records are not bound to their
originating operation in a tamper-evident history.

Automatic reconciliation now returns `manual-review` for unresolved marketplace
operations. A caller-supplied lookup cannot mark an operation applied or absent,
and public ledger append rejects reconciliation entries. Historical reconciliation
and failed-outcome assertions do not clear unresolved operations. Ledger persistence
failures, duplicate operation attempts and interrupted writes remain blocking.
No cleanup action is authorized by the in-memory planner.

Remaining limitation: the backend has no marketplace row-delete operation.
Cancellation and booking-history records must be retained where physical
deletion is unsupported. Reconciliation and cleanup are explicit and report
manual-investigation records rather than broad deletion.

## Focused Milestone 6 existing-environment decision

**Decision: NOT SAFE TO RUN**

### Minimal controlled workflow — current preparation

**Decision: NOT READY.** Use the previously verified existing test target and
the three established accounts; this assessment did not reconnect to providers
or repeat the infrastructure investigation.

The smallest proposed run is:

1. Generate a unique run ID, event ID, slot ID and application ID. Persist the
   start time and mutation intent in a private run record before publishing.
2. Publish one labelled event and slot as the promoter. Read back the exact
   event, promoter and slot IDs and their relationship before continuing.
3. Apply as the band. Read back the exact application, event, slot and band
   IDs before inviting it; read back the invitation state before accepting.
4. Accept as the band. Read the database-generated booking ID and verify its
   exact application, event, slot, promoter and band relationships from both
   accounts.
5. After establishing that every affected child record belongs to the run,
   cancel the exact event. Verify the event, application and booking states
   and preserved booking history from both band and promoter accounts.
6. Record each step's outcome, all created IDs and dependencies, unresolved
   outcomes and final completion status. Stop on a failed readback, unexpected
   record or ambiguous mutation; do not retry an uncertain operation or delete
   any row. Preserve cancelled event and booking history.

Venue availability is a shared per-venue record and is excluded. Venue requests
are also excluded from this minimal journey.

**Blocking safety boundary:** published events are visible to other users.
`cancel_event` updates every active application, confirmed booking and venue
request attached to the event, not only the records created by the run. Another
client can add a child after a read-only check but before cancellation; the
current backend has no atomic expected-child-ID check. A unique event ID,
test-labelled title or pre-cancellation query alone does not close this race.
The minimum practical prerequisite is an enforceable quiet test window covering
all other clients and sessions that can interact with the event throughout the
run; if that cannot be guaranteed, an atomic server-side check of the exact
allowed affected records is required before cancellation. Such a backend change
needs separate authorization.

**Run preparation remains incomplete:** the existing suite includes negative
mutations, extra events and venue operations, relies on caller-supplied record
IDs without complete readback, and does not check the three account IDs against
the established IDs. Its existing-test ledger initialization and writes are
currently refused, and the ledger does not record a run start time or final
completion status. Before a controlled run, narrow the suite to the steps
above, add the exact readbacks and account-ID checks, and adapt the existing
private run record to capture the required start, outcomes and completion.
Keep the live guard enabled until the boundary and run record are integrated
and verified. Authorization to run does not establish those safeguards.
No new ledger system is needed.

### Test-only session and cancellation safeguards

The separately located
[migration](../../hasura/test-only/migrations/1796640000000_session_provenance/up.sql),
[metadata fragment](../../hasura/test-only/metadata/functions.yaml), and
[JWT configuration](../../hasura/test-only/jwt-config.json) are outside the
normal Hasura migration and metadata paths. They have not been applied and
their presence does not establish readiness for a live test.

The migration requires separate existing `harmonise_test_operator` NOLOGIN and
restricted `harmonise_test_runtime` roles, with no membership between them.
A trusted schema owner installs the SQL. A separately authorized operator
login inherits the operator role; neither that login nor its credentials may
be accessible to Hasura, clients, or the runtime role. The operator-only
SQL files must be run as one transaction with errors stopping execution; the
migration owner must also be authorized to execute the existing marketplace
functions, including the restricted `public.cancel_event`. The operator-only
`create_run` approves one account of each type and records the database login.
The [operator enrollment command](../../backend/hasura/operatorSessionEnrollment.ts)
checks the Clerk Development instance, user and active non-impersonated session
using the Backend API before calling `enrol_session`. Each session ID can be
enrolled only once; the run expires within eight hours and the binding expires
at the earliest of the provider expiry, run expiry, or 15 minutes. A different
session must be enrolled separately. Enrollment also checks the configured
operator connection against the exact Neon project, branch, database and
provider-reported direct writable endpoint. The command needs `NEON_API_KEY`,
`CLERK_SECRET_KEY`, `HARMONISE_ENROLL_DATABASE_URL`,
`HARMONISE_ENROLL_CONFIRMATION=YES_OPERATOR_ONLY`, `HARMONISE_ENROLL_RUN_ID`,
`HARMONISE_ENROLL_SESSION_ID`, `HARMONISE_ENROLL_USER_ID`,
`HARMONISE_ENROLL_EMAIL`, and the separately approved
`HARMONISE_ENROLL_CLERK_INSTANCE_ID`. Run it only on a trusted operator
machine with `node --experimental-strip-types
backend/hasura/operatorSessionEnrollment.ts`. Never put these credentials
or session identifiers in client builds or logs.

An enrollment transport or cleanup error can occur after commit. Before any
retry, use the operator-only `harmonise_test.enrollment_status(run_id,
session_id)` to check the exact persisted binding. The operator-only
`harmonise_test.run_records(run_id)` returns exact created IDs and parent event
IDs for read-only reconciliation; it does not authorize deletion. Both
functions, and the operator-only `harmonise_test.run_history(run_id)` audit
reader, exclude the private capability.

Each `public.test_*` function receives Hasura's hidden `hasura_session` JSON,
looks up the exact enrolled `sid` and `sub`, and sets a database-generated
capability only for the operation. Private triggers record creation and
updates in the same transaction, including indirect bookings. They refuse to
adopt existing unmarked rows, modify records belonging to another run, or
delete marked records. Venue availability already present before a run cannot
be changed by that run. Existing ordinary cancellation remains available for
unmarked events; ordinary operations cannot mutate marked records.

The test cancellation locks the event first, checks all slots, applications,
bookings and venue requests for exact same-run provenance and verifies booking
relationships, then calls the existing cancellation function. Child triggers
also acquire the parent event lock before inspecting provenance, including
unmarked inserts. Test operations require READ COMMITTED isolation so each
post-lock check observes committed concurrent work. Errors roll back the
complete transaction; cancellation and booking history remains.

#### Session-claim investigation

Clerk documents `sid` as the session ID in a signed session token, but
[its JWT-template documentation](https://clerk.com/docs/guides/sessions/jwt-templates)
states that custom JWTs do not include session-bound `sid`. The existing test
token source requests a custom `hasura` template. A decoded JWT is not proof
that Hasura validates its signature or that its session claim reaches SQL.

The test-only JWT configuration maps the signed session token's `$.sid` to
`x-hasura-session-id` and `$.sub` to `x-hasura-user-id`, with only the
existing `user` Hasura role. It has no default for either identity claim.
Hasura documents that `claims_map` overrides namespace-based mapping, so this
is not a drop-in addition to the current template. Test clients must obtain
a Clerk **session token** (`getToken()` without the `hasura` template) and
call the test-only operations. The native app uses the custom template by
default; its explicitly enabled controlled-test mode uses session tokens and
the test-only operations. See
[Hasura JWT configuration](https://hasura.io/docs/2.0/auth/authentication/jwt/#claims_map)
and [Clerk session-token claims](https://clerk.com/docs/guides/sessions/session-tokens).

Hasura documents that a tracked function's configured `session_argument` is
populated with session variables and omitted from GraphQL arguments. Before a
separately approved deployment, confirm that the deployed Hasura version
supports `extra_required_claims`, configure its test-only
`HASURA_GRAPHQL_JWT_SECRET` from the checked-in JSON, and merge the test-only
function fragment into the **test** source's metadata. Verify the JWKS,
issuer, signature, expiration, `sid` and `sub` mapping, and that forged
headers or GraphQL arguments cannot override them. The checked-in files do not
establish these deployed properties. Never expose the Hasura admin secret,
database credentials, or operator credentials to the test client.

Clerk verification is point-in-time: neither the reader nor Hasura
automatically detects a session revoked after enrollment while its signed JWT
remains valid. Binding lifetime limits but does not eliminate that window.
Quiesce compromised sessions and do not authorize testing without an
independently reviewed revocation policy. Keep the live-test guard enabled.

The essential database/source facts below are verified read-only:

- Neon project `snowy-frog-04228173`, branch
  `br-shy-flower-bjkkupp1`, database `neondb`.
- Hasura source `default` reports `current_user` and `session_user` as
  `harmonise_test_runtime`.
- `harmonise_test_runtime` is not a superuser, role creator, database creator
  or RLS-bypass role.
- The deployed metadata tracks the events, slots, applications, confirmed
  bookings, venue availability and venue booking request tables. The `user`
  role has select permissions and the marketplace mutations are exposed through
  reviewed server-side functions.
- The established account/profile rows are:
  band `user_3NCFaE9CfjuK2zfTFxlk1DM4yWd`,
  promoter `user_3NCHELukSMVhUMljqjxzWVcOUck`,
  venue `user_3NCHYu2ESwFuPGbXeAV9OX45xGl`.

These facts do not authorize live execution.

#### Follow-up read-only verification

The Neon API identified the configured `frontend/.env.local` `DATABASE_URL`
as the pooled writable endpoint for the project, branch and database above.
A TLS-verified connection reported `neondb_owner` as both current and session
user and returned the expected Neon project and branch settings. The login has
role-creation and database/schema creation privileges, can act as owner for the
six marketplace tables, and can execute all eleven existing marketplace
functions wrapped by the test migration. The runtime role is not a member of
the owner role. This is not a migration rehearsal or proof that a pooled
connection is appropriate for every migration operation.
A separate TLS-verified connection to the provider-identified direct writable
endpoint also reported the expected project, branch, database and owner login.

The SQL migration does not read `NEON_DISPOSABLE_OWNER_DATABASE_URL`. A future
trusted migration runner requiring that variable must load `DATABASE_URL` from
the existing private environment file directly into its own process environment
under that name, without writing another secret file or passing the URL as a
command-line argument. It must revalidate the target and connection before use.
Do not pass the owner URL to the enrollment command: it instead reads
`HARMONISE_ENROLL_DATABASE_URL`, requires a separately restricted operator
login, and rejects pooled endpoints and elevated logins. The test schema and
operator role were not present at this check.

Clerk returned Development instance `ins_3N0ddRH103UUnXbEHOt4TcTvzrw` and a
primary frontend domain matching the expected test domain and native
publishable key. The independently authenticated Clerk dashboard associates
that domain and the Harmonise application with the same instance ID. Each of
the three established user IDs resolved to a Clerk user. The three accounts
subsequently signed in, and each active session was verified with the Clerk
reader; none has been enrolled.

The running test Hasura reported JWT authentication with the existing
`https://hasura.io/jwt/claims` namespace and no `claims_map`. The authenticated
Hasura Cloud project identified its configured JWKS URL as the expected Clerk
Development domain, with no configured issuer or audience. The Clerk `hasura`
template lacks `sid`, and neither the checked-in mapping nor the test-only functions are
deployed. Switching to that mapping requires test clients to use signed
session tokens and test-only operations; it is not compatible with the
default native token request or legacy live token source. The legacy token
source also revokes the minted session before returning a token from `mint`.
The guarded marketplace suite now verifies signed session tokens and the
corresponding Clerk users and sessions, reads back their operator-enrolled
bindings, and selects the test-only functions. Active-run expiry, provenance
reconciliation and safe cleanup are not integrated. The separate backend live
suite still uses the legacy token source. Do not remove the live guard to
bypass these prerequisites. Expected rejected mutations currently leave an
unknown journal outcome, blocking subsequent operations until independent
reconciliation is available.

The authenticated Clerk Backend API confirmed the three configured fixture
emails resolve to the established user IDs. After normal sign-in, the session
reader verified one active, non-impersonated session for each account.
Standard session JWTs minted from these sessions had valid signatures and
matching issuer, `sid` and `sub`; none contained an audience claim. The running
Hasura rejected all three with `jwt-invalid-claims`, while accepting the
existing custom-template tokens for all three accounts. This confirms the
current configuration cannot authenticate the session tokens required by the
test-only design. The Clerk frontend domain and JWKS endpoint matched the
expected Development domain and dashboard instance ID. The designated venue
had no existing availability row at the earlier check; recheck immediately
before a run.
The actual `verifiedMarketplaceSessions` implementation subsequently verified
all three signed tokens, users and distinct active sessions against Clerk. The
token endpoint required an empty JSON body. Its signed JWT headers also
contained Clerk-specific `cat` and `oiat` fields; the verifier accepts those
fields while continuing to reject unrecognized or critical headers.

The authenticated Hasura Cloud dashboard identifies project
`2a2c8367-0855-479e-bd9d-10bb94dac21b` as `harmonise-test` and shows the
expected GraphQL endpoint. It is on the Free tier. Applying the test-only
mapping globally would affect existing clients using the current custom token;
the cutover and compatibility of those clients must be addressed before it is
deployed. Hasura documents multiple JWT secrets as available only on its
Professional and Enterprise tiers.

The proposed operator login has not been created or audited. A read-only
preflight found that `PUBLIC` can execute 23 existing public functions, none
of them security-definer, and has no privileges on public tables. Effective
operator privileges and safe failure of unauthorized operations still require
verification after the restricted role is established.

Latest local verification passed 1,313 offline tests (22 skipped),
35 focused native tests, and 19 separate-transaction tests against a local
disposable PostgreSQL server. Native typechecking, the web build, and iOS and
Android Expo exports also passed. These results do not verify deployment,
enrollment or marketplace behavior against the live test services.

### Specific unresolved blockers

1. **Clerk provenance was incomplete at this assessment.** See the later
   fresh Clerk verification below for the current result.
2. **The live guard remains enabled.** `refuseUnpreparedLiveTests()` aborts
   every live entry point before loading the test config or contacting a live
   service.
3. **Existing shared-test data is not isolated.** Read-only inventory found
   existing events, applications, confirmed bookings and venue requests. The
   run boundary does not prove that random-ID creation cannot affect them or
   that every indirect row is run-owned.
4. **Exact cleanup is incomplete.** The backend has no direct row-deletion
   operations for applications, bookings or venue requests. Cancellation
   preserves history, but physical cleanup cannot currently remove all records
   created by a run.
5. **A real private run ledger is not initialized.** The journal code is
   offline-tested, but its identity and ownership checks are not sufficient
   to authorize a run against the existing test database.

### Earlier proposed workflow

The earlier proposal included venue history and requests. It is superseded by
the minimal controlled workflow and specific prerequisites above. No owner
PostgreSQL connection, broad mutation or row deletion is authorized.

## Remaining-blocker resolution assessment

### Clerk identity and account provenance

Authenticated read-only Clerk API verification passed:

- `GET /v1/instance` returned a valid Clerk instance with
  `environment_type: development`.
- The native publishable key decodes to
  `mighty-sparrow-6930.clerk.accounts.dev`, matching the intended test domain.
- A paginated complete inventory scan examined 3 users and found no duplicate
  or unexpected email match for the three configured accounts.
- Exact reads matched:
  band `user_3NCFaE9CfjuK2zfTFxlk1DM4yWd`,
  promoter `user_3NCHELukSMVhUMljqjxzWVcOUck`, and
  venue `user_3NCHYu2ESwFuPGbXeAV9OX45xGl`.
- No Clerk user was created, modified or deleted.

That assessment alone did not bind the authenticated instance to the native
publishable-key domain. See the later fresh domain check below.

### Private run ledger and restart recovery

The existing private ledger implementation is operational for offline use:
it requires a private, repository-external, owner-only directory and file,
writes and fsyncs operation intent and record evidence, retains stale locks,
and refuses interrupted JSON or invalid state transitions.

`marketplaceRunJournal.ts` rejects repeated exact action/record operation
attempts after restart. Lost responses remain unresolved and require manual
review until independent reconciliation is implemented.

Offline tests cover ledger persistence, restart recovery, ambiguous outcomes,
confirmed absence, foreign-run evidence and duplicate attempts. This ledger
must still be supplied as a private run ledger with exact run/approval and
protected-user evidence before any live suite may load. The live guard remains
enabled and no live reconciliation or cleanup is authorized.

### Verification evidence: private synthetic ledger

The existing append-and-fsync implementation initialized a synthetic ledger
outside the repository in
`/home/pea/.copilot/session-state/ad35a910-e341-42a7-860a-b6a9e6f5b958/files/milestone6-ledger/synthetic-recovery-ledger.jsonl`.
The ledger directory is mode `0700` and the ledger file is mode `0600`.

The synthetic restart check preserved run identity and recorded an unknown
operation followed by a caller-asserted `confirmed_applied` entry. That entry
is no longer treated as authoritative reconciliation. It did not create or
reference any real marketplace record.

The ledger accepts an `existing-test` identity envelope for
`snowy-frog-04228173`, `br-shy-flower-bjkkupp1`, `neondb`,
`harmonise-test.hasura.app/v1/graphql`, source `default` and runtime role
`harmonise_test_runtime`. However, these fields, the Clerk instance ID and the
timestamp are caller-supplied assertions, not authenticated provider evidence.
A fabricated matching envelope can pass. Validation also rejects an aged
envelope when reopening a ledger, obstructing recovery, and targets without an
envelope are not categorically restricted to known non-production identities.
The cleanup planner's synthetic and run-owned markers are in-memory assertions,
not an authoritative binding to persisted provenance. These mechanisms do not
authorize real cleanup. The synthetic ledger proves persistence mechanics but
not a live existing-environment run ledger.

### Fresh initialization assessment — 2026-12-14

**Decision: NOT READY. No real ledger or real run identity was created.**

- Authenticated read-only Clerk requests returned a Development instance. The
  same secret's domain listing included the native publishable key's frontend
  API domain `mighty-sparrow-6930.clerk.accounts.dev`. Each of the three
  configured primary-email lookups returned the documented exact user ID;
  the paginated inventory contained one match per account and three users in
  total. The inventory is not a guaranteed stable snapshot. No account was
  changed.
- No fresh Neon/Hasura evidence envelope was obtained. The existing Neon reader
  rejects the shared branch, and the Hasura probe is stopped by the unconditional
  live guard and does not establish an independent instance/source binding.
  Configured target strings and earlier observations cannot substitute for
  fresh authenticated evidence. No database or Hasura request was made during
  this assessment.
- The only ledger checked was the synthetic recovery ledger at the path above:
  its directory and file modes were `0700` and `0600`, respectively. No real
  ledger location or run ID exists. Forty focused offline ledger and planner
  tests passed; they do not prove authenticated infrastructure binding,
  synthetic-to-real isolation, or authoritative foreign-record exclusion.
- Before initialization, implement and review a fresh provider-backed evidence
  binding for the approved target without bypassing the live guard; preserve
  readable historical ledgers while enforcing freshness at authorization;
  and bind reconciliation and cleanup to exact persisted run provenance rather
  than caller assertions. Confirm the full mutation journal and cleanup boundary
  before considering a controlled test.
- Marketplace row deletion is unsupported. Cancellation and booking history
  remain, and exact-ID cleanup cannot physically remove all created records.
  No marketplace mutations or live tests were performed; the guard remains
  enabled.

### Ledger hardening status

Creating an `existing-test` ledger is now refused even when the asserted
identity fields match. Historical matching headers can be read after their
asserted timestamp ages, but appending to them is refused; reading is not
authorization to resume. Unexpected target fields are rejected. There is no
authenticated evidence refresh event or cryptographic run binding yet, and no
validity duration can substitute for provider re-verification. Existing
non-`existing-test` headers are not proof that a target is non-production.

Before real initialization, connect independently authenticated Neon,
Hasura and Clerk evidence to a reviewed, run-bound integrity mechanism and
define per-provider expiry and refresh policies. Preserve the original
evidence and append separately verified refresh events; obtain fresh verification
before resumption. Provider observations must establish the actual Hasura
endpoint and source connection, not just match configured strings. Do not
represent a local signature or timestamp as a provider attestation.

Before cleanup is enabled, bind each persisted created record and its
dependencies to its originating operation and verify ownership independently.
The current ledger does not detect all valid-JSON modifications or omissions,
and callback-supplied records and reconciliation are not trusted evidence.
Physical marketplace row deletion is unsupported; cancellation and history
may persist. Keep the live guard in place.

## Milestone 6: consolidated authorization checklist

**Current decision: NO GO.** This is a future checklist, not permission to
connect, provision, create users, run tests or clean up. Evidence must be
current, independently authenticated, retained privately and tied to the
specific approved run and targets. A configured value, hostname, ledger
approval UUID, screenshot, mock, historical deployment or operator assertion
alone is not proof of provider identity. Keep the existing unconditional guards
until the missing controls are implemented and independently reviewed.

### Provider evidence and access

“Read-only” below describes the proposed observation, not necessarily the
credential: Hasura admin and Clerk secret keys can authorize mutations.
Never send credentials to an endpoint until its provider identity and binding
to the approved target have been independently established. The exact
requirements and limitations of the Hasura interfaces are detailed in
[Hasura verification](#hasura-verification-evidence-and-prerequisites).

| Required fact | Authoritative evidence and read-only access | Existing code and missing inputs |
| --- | --- | --- |
| **Neon project, branch, database, lineage and endpoints** | Authenticated Neon project, branch, branch-database and branch-endpoint control-plane reads. Establish an empty-parent lineage at creation time or a separate schema-only project without copied data. Provider identity must also be bound to the actual SQL and Hasura connections, including each pool or route. These reads are read-only; lineage and emptiness need additional independently reviewed evidence. | `createNeonDatabaseEvidenceReader` retrieves project, branch, parent, database ID/name and endpoints together, rejecting ambiguous database or endpoint entries. It rejects missing parent IDs, including root-branch responses; handling roots needs authoritative evidence. It does not establish contents or live-connection identity and is not wired to a runner. Supply approved project ID, branch ID, database name, parent/project origin evidence and a private Neon API key authorized for these reads; the readers define **no environment-variable name** for that key. |
| **Database identity, isolation and actual emptiness** | Authenticated provider/TLS-bound connection identity before other SQL and revalidation for each connection; read-only PostgreSQL catalog enumeration and counts using a principal able to see **all** relevant rows, unaffected by RLS. Include all application schemas, tables/partitions and indirect records, and inspect unexpected relations; prove no copied application or protected data. Treat migrations/system bookkeeping separately from application data. Independently verify network/credential boundaries exclude production and shared data. These inspections can be read-only. | No authoritative database identity or content reader is implemented. `verifiedDatabase.ts` is disabled and its prepared `neon.project_id`/`neon.branch_id` settings are not established as authoritative or even available. `assertEmptyApplicationRelations` only checks caller-supplied names/counts. Supply an approved provider-backed pre-connection binding, a separately scoped read-only inspection credential, complete schema/relation scope, visibility/RLS evidence and network-boundary evidence. The legacy direct SQL suite expects secret `HARMONISE_TEST_DATABASE_URL`; its declaration or hostname does not prove its destination. |
| **Schema and migration compatibility** | Read-only catalog and migration-history inspection on the independently verified database; compare with the reviewed migration set, constraints, triggers, functions and metadata. Resolve actual `user_accounts.name` versus historical `username` state without silently changing the application model. Inspect any existing cancelled events before the cancellation migration; the clean disposable application database must have none. | No complete live schema/history verifier exists. Supply approved migration history, expected schema and reviewed reconciliation/deployment plan; mismatches, missing objects or prior conflicting migrations are NO GO. Inspection is read-only; migrations, grants and metadata changes require separate mutation approval. |
| **Hasura instance and endpoint** | Authenticated provider control-plane contract or independently verifiable provider attestation binding the actual running project/instance ID to the endpoint, distinct from production and the shared project. Cloud console access alone does not establish a documented machine-verifiable binding. Read-only evidence is required before sending the admin secret. | No authoritative instance reader or established Cloud API/attestation contract exists. Supply approved disposable and protected Hasura project IDs, endpoint binding, and the provider-supported identity mechanism and its read-only authorization; no credential variable is defined for that mechanism. Obtain provider evidence or remain blocked. |
| **Actual source and Neon mapping** | On the independently bound instance, admin-authenticated metadata export and fixed `run_sql` with `read_only: true`, reconciled with provider-backed source connection and Neon endpoint/branch evidence. Inspect environment-backed connections, replicas, connection sets/templates and all routes/pools. A single `current_database()`/`current_user`/`session_user` result does not bind every route to a Neon branch. Operations can be read-only, but the admin secret is powerful and exports may contain secrets. | `hasuraSourceProbe.ts` is disabled, inspects only a narrow mocked configuration and ends in refusal; it cannot prove the instance, source mapping or every connection. Supply disposable-only secret `HASURA_GRAPHQL_ADMIN_SECRET`, source name `default`, approved Neon identifiers and authoritative route/connection evidence. Never reuse the shared project's secret. |
| **Metadata-store separation** | For self-hosted Hasura, independently authenticated deployment-control-plane evidence of the running process's effective metadata connection and separately authenticated provider/database identity. For Cloud-managed storage, obtain a documented authenticated provider contract or verifiable project-bound attestation proving separation. This evidence can be read-only; metadata export alone does not identify its storage. | No reader or sufficient Cloud evidence exists. Supply provider-backed metadata-store identity/separation evidence and authorized access. The current model requires a different database on the **same Neon project and branch**; Cloud-managed storage may not fit. A reviewed evidence model is needed, not a fabricated Neon identity or a relaxed separation check. |
| **Restricted database role and effective privileges** | Independently verified read-only catalog queries for `harmonise_test_runtime`: database/schema/table/column/sequence/function privileges, effective `PUBLIC` and inherited/settable memberships, ownership and role flags, RLS/bypass, views and their owners, function signatures, owners, `SECURITY DEFINER` and dependencies. Compare the full discovered object set and effective allow/deny results to the reviewed policy. Catalog inspection alone cannot prove all runtime behavior. | No authenticated runtime catalog reader or complete policy is integrated; the verifier compares supplied arrays only and currently requires no reachable role except the runtime role. Supply a read-only inspection login with sufficient role/catalog visibility, the approved complete object/privilege matrix and function/view/RLS policy. Source `current_user` **and** `session_user` must be the runtime role, not the owner. Direct SQL concurrency tests separately use `neondb_owner` and require distinct authorization and verified credentials; they do not prove restricted-role behavior. |
| **Hasura metadata, authorization and JWT configuration** | Admin-authenticated `export_metadata`, consistency/config inspection and read-only catalog evidence on the verified target. Compare all tracked objects, row/column/function permissions, role relationships, actions, event/cron triggers, remote schemas and routing with a reviewed policy. Verify issuer, signing keys/JWKS, audience if configured, claims namespace/format and allowed/default roles against the approved Clerk instance and JWT template. Configuration inspection is read-only; authenticated end-to-end JWT/permission tests need separately authorized sessions and, for mutation-denial probes, mutation approval. | The disabled probe checks a few configuration fields, not complete permissions, consistency, issuer/key binding or effective behavior. Supply a sensitive disposable admin secret, reviewed full Hasura policy and metadata, authorized configuration access, approved Clerk instance and `hasura` JWT template evidence. Test tokens/sessions and their lifecycle must be run-scoped; no test JWT or secret belongs in logs. |
| **Clerk instance and Development status** | Authenticated Clerk Backend API `GET /v1/instance`, comparing provider-returned `id` and `environment_type` with an independently approved instance ID. This is read-only. | `createClerkInstanceReader` implements the read and comparison is represented in the verifier, but neither is connected to live runners. Supply the approved exact instance ID and private Development-instance `CLERK_SECRET_KEY` authorized for the read. `HARMONISE_DISPOSABLE_CLERK_INSTANCE_ID`, key prefixes and publishable keys are inputs, not independent proof. |
| **Protected users and complete inventory** | A provider-backed complete stable snapshot, or documented visibility/consistency guarantees **and** independently verifiable quiescence covering all user/email creation, modification and deletion, including in-flight and provider-side changes. Compare all user IDs, addresses and primary associations with the reviewed protected baseline and approved fixtures. Reads can be read-only; establishing/enforcing a window may need separate operational approval. | The Clerk list reader paginates and fixture reader checks exact primary email, but no snapshot, complete count guarantee or verifiable quiescence exists. Two matching scans do not prove completeness. Supply the provider contract/control and monitoring evidence, an approved baseline including all protected IDs/emails, and `CLERK_SECRET_KEY` with adequate user-list/lookup access. The current verifier still unconditionally refuses without this. |
| **Disposable identity provenance and cleanup** | After separately approved creation, authenticated exact-ID signup/user read-back, creation outcome and run/operation/instance-bound durable ledger; reauthenticate the Development instance and compare against protected identities immediately before any separately approved exact-ID deletion. Read-back is read-only; creating users, sessions or deleting users is not. | Gated backend and browser creation/read-back and `assertClerkCleanupEligible` exist but cannot execute live; signup-reported IDs remain unverified until all checks pass. No automatic deletion, cleanup-outcome journal, provider-backed ambiguous-outcome recovery or live lifecycle integration exists. Supply the approved run/instance IDs, protected baseline, private ledger location, Development-instance Clerk secret with the necessary API permissions and independently reviewed provenance/cleanup procedure. Never use email, inventory membership, an unverified ID or an unknown outcome as deletion authority. |
| **Browser trust, Test mode, JWT and downstream effects** | Authenticated Development-instance settings and approved provider/deployment evidence for Test mode, email-code/password flow, MFA/Device Trust, bot protections, JWT template, webhook subscriptions/delivery queues, receiver code/configuration and all database/external destinations. Inspect deployed Hasura triggers/functions as well. Configuration reads can be read-only; proving actual signup, login, event delivery or side effects requires a separately approved controlled mutation. | No deployed-settings, webhook, queue or downstream-effect verifier exists. Supply authorized read-only provider/deployment access, complete receiver/destination inventory, network boundaries, quiescence/drain/replay controls and reviewed attribution/cleanup plans. Confirm `+clerk_test`/`424242` behavior, supported factors and whether separately designed Testing Token support is required; the second-browser test currently assumes a device challenge. |

Public configuration values are `VITE_HASURA_GRAPHQL_ENDPOINT` and
`VITE_CLERK_PUBLISHABLE_KEY`; they are not secrets or evidence. The legacy
loader also requires `HARMONISE_TEST_BAND_EMAIL`,
`HARMONISE_TEST_PROMOTER_EMAIL`, `HARMONISE_TEST_VENUE_EMAIL` and
`CLERK_SECRET_KEY` in addition to the admin secret, and is pinned to the shared
test Hasura project rather than a disposable instance. Its key-prefix and host
checks do not independently verify identity. The browser reads
`HARMONISE_DISPOSABLE_LEDGER_PATH` and
`HARMONISE_DISPOSABLE_CLERK_INSTANCE_ID` from the process environment; the
marketplace helper reads the ledger path from its test environment file.
Retargeting must replace the legacy pin with stronger independently verified
binding, not remove isolation checks. Never expose secret values in `VITE_`
variables, frontend code, output, traces or committed files.

The opt-in profile probe currently expects `HARMONISE_ISOLATED_CONFIRMATION`,
`HARMONISE_ISOLATED_PROFILE_CONFIRMATION`, `HARMONISE_ISOLATED_ENDPOINT` and
`HARMONISE_ISOLATED_BAND_USER_ID`, `HARMONISE_ISOLATED_PROMOTER_USER_ID`,
`HARMONISE_ISOLATED_VENUE_USER_ID`, plus the secret
`HARMONISE_ISOLATED_BAND_USER_JWT`, `HARMONISE_ISOLATED_PROMOTER_USER_JWT`
and `HARMONISE_ISOLATED_VENUE_USER_JWT`. The reservation probe expects secret
`HARMONISE_ISOLATED_USER_JWT`, or for row isolation,
`HARMONISE_ISOLATED_ROW_CONFIRMATION`, `HARMONISE_ISOLATED_FIRST_RESERVATION_ID`,
`HARMONISE_ISOLATED_SECOND_RESERVATION_ID` and secret
`HARMONISE_ISOLATED_FIRST_OWNER_JWT`, `HARMONISE_ISOLATED_SECOND_OWNER_JWT`
and `HARMONISE_ISOLATED_UNRELATED_USER_JWT`. These are legacy inputs, not
evidence that identities, tokens or endpoints are run-scoped. The separate
shared fixture CLI uses
`HARMONISE_FIXTURE_LEDGER_PATH`, not the disposable ledger.

### Live paths and data effects

All paths below are blocked by `refuseUnpreparedLiveTests`; no effect has been
verified live here. “Denied” is an intended assertion, not a guarantee: a
misconfigured permission can make a negative mutation persist.

| Entry point | Effects and dependencies |
| --- | --- |
| [`registration.live.spec.ts`](../../frontend/e2e-live/registration.live.spec.ts) (`e2e:live`) | Creates a band Clerk user through browser signup, verifies email and activates sessions; application authentication may provision account, profile and role-profile rows. Reload/sign-out/sign-in and a separate browser add session and possible webhook effects. It holds only the configured GraphQL endpoint while provenance is checked, assumes a device-code challenge and has no user/database teardown. Coordinate the band with the other two fixtures rather than silently creating a fourth. |
| [`liveBackend.live.ts`](../../backend/hasura/liveBackend.live.ts) (`test:live`) | Looks up three existing Clerk users by email, repeatedly creates/revokes sessions and mints tokens; creates accounts and role profiles when absent, edits profiles and runs cross-account/anonymous checks. Negative writes include attempted spoofed insert, cross-owner update and **`delete_user_accounts(where: {})`**. The broad deletion probe can delete all accessible accounts if permissions are wrong; it is allowed only on the independently proven empty disposable database populated solely with run-owned fixtures. No cleanup is implemented. |
| [`marketplaceCancellation.live.ts`](../../backend/hasura/marketplaceCancellation.live.ts) (`test:live`) | Requires the three matching accounts; repeatedly creates/revokes Clerk sessions. Publishes events and slots, creates applications, invitations, bookings and venue requests, accepts and cancels them, preserves histories and attempts forbidden direct updates. Direct PostgreSQL **owner** connections insert draft event/slot rows and execute cancellation, rollback, row locks and concurrent application/invitation/venue transactions in both orderings. Failed calls and trigger-generated records can persist; no complete mutation journal or cleanup exists. |
| [`accountProfile.integration.test.ts`](../../backend/hasura/accountProfile.integration.test.ts) (opt-in ordinary Vitest) | Caller-supplied IDs/JWTs provision and edit three account/profile sets, check public profile reads and attempt cross-owner updates. Identity provenance and mutation journal are absent; the intended denial can mutate if misconfigured. |
| [`isolatedPermissions.integration.test.ts`](../../backend/hasura/isolatedPermissions.integration.test.ts) (opt-in ordinary Vitest) | Issues read-only anonymous/authenticated reservation and row-isolation queries using supplied JWTs and reservation IDs. Row checks require two existing disposable reservations and three identities; creating those fixtures is a separate mutation and outside the basic empty-database state. `liveBackend.live.ts` also calls the reservation permission query, so its schema/permissions are a dependency unless the suite is separately revised and reviewed. |
| [`provisionFixtures.ts`](../../backend/hasura/provisionFixtures.ts) / shared [fixture procedure](create.md) and [cleanup](cleanup.md) | Separate six-user shared-test procedure: consumes pre-existing identities, creates/revokes Clerk sessions and provisions account/profile data. Its ledger and account-only cleanup do not establish this run's creation provenance or safely clean marketplace dependencies. Do not treat it as this disposable run's setup or cleanup. |

Ordinary unit tests and demo-mode browser tests must stay independent of these
services. Do not run any live path to discover whether its guard works.

### Ordered prerequisites and approvals

1. **Offline implementation and review, before live access.** Obtain a
   provider-backed Hasura identity/metadata-store solution and implement all
   missing source, endpoint, runtime and database-content readers, including
   secure pre-connection binding and connection rechecks. Implement a
   staged pre-fixture/post-fixture verification contract: the current
   `verifyDisposableIsolation` requires three fixture identities before it
   checks emptiness, yet fixtures must not be created before the environment
   and protected baseline are verified. Preserve all checks and the final
   refusal until the new gates and evidence are independently reviewed;
   replace the unconditional refusal only as part of that reviewed, fail-closed
   integration, never by bypassing it.
2. **Offline lifecycle and test work.** Integrate verified run/target/identity
   evidence and the durable journal into every live entry point, including
   session creation/revocation, GraphQL and direct SQL, generated/dependent
   records, triggers, retries and failure outcomes. Design journaled
   concurrent transactions: the existing single-unresolved-operation rule
   prevents the intentional concurrency tests. Split or coordinate the
   browser-registration phase so its one band creation can occur under fixture
   approval, then be reused without recreating that role when the later suite
   runs; the existing test always attempts creation. Implement fail-closed recovery,
   exact-ID cleanup/outcome verification, branch cleanup verification and
   webhook replay/side-effect controls; unknown IDs remain ineligible. Review
   browser challenge handling and token setup. Add focused offline failure,
   concurrency, restart and isolation tests; run the applicable offline tests,
   strict typecheck and build, and resolve or explicitly disposition failures.
   The last full unit run recorded one unrelated venue-calendar failure; it is
   not evidence of a clean baseline.
3. **Approve read-only verification separately.** An operator selects and
   records the exact disposable project, branch, database, Hasura instance,
   Clerk Development instance and protected targets; supplies private
   credentials and provider-backed identity evidence; and approves the scope,
   time window and independent reviewer. Authenticate and bind the Neon and
   Hasura targets before any database connection or admin secret is sent.
   Verify Clerk identity, protected baseline/quiescence, network boundaries,
   webhook/downstream configuration and current schema/history. Stop if any
   source or credential might reach production or shared data.
4. **Approve preparation mutations separately, if needed.** Only after target
   identity and isolation are established, an authorized operator may
   provision the reviewed disposable infrastructure and apply the reviewed
   schema/migrations, restricted-role grants and matching metadata in a
   controlled order, with rollback access and without restoring an owner
   source. Do not copy production/shared data. These steps are not read-only.
   Reauthenticate all targets after any deployment or source change.
5. **Read-only pre-fixture verification.** Verify the complete application
   relation inventory is empty, the real source and separate metadata store
   are bound to approved targets, all runtime privileges/Hasura permissions and
   JWT settings match reviewed policy, and schema/migration history is
   compatible. Verify the protected baseline and operational controls remain
   valid. Do not mistake an empty parent, an empty partial list or an
   RLS-filtered count for an empty target.
6. **Approve fixture mutations separately.** Approve the exact three roles,
   creation paths, run ID, side effects, maintenance window, responsible
   operator and recovery/cleanup plan. Record intent before each creation;
   preserve provider-generated exact IDs and verified read-back before
   dependent operations. Establish disjointness and required controlled Clerk
   inventory evidence; then explicitly verify the database contains only the
   authorized run footprint as provisioning occurs. Account for all sessions,
   webhooks and indirect writes. Never retry an ambiguous create blindly.
7. **Authorize the first test run separately.** Reverify target, source,
   permission, fixture and ledger evidence; review the exact suite set and its
   negative writes/direct-owner SQL. Record explicit approval for that set and
   its bounded effects, then run only under the newly implemented guards.
   Stop on drift, incomplete evidence, unexpected effect, failed persistence,
   ambiguous operation or credential/permission error. A controlled live
   browser/signup observation is itself a mutation and cannot precede fixture
   mutation approval.
8. **Separate cleanup approval and verification.** Stop clients, account for
   sessions/outstanding JWTs and webhook retries/replays, resolve or quarantine
   all unknown outcomes, and independently verify the exact disposable branch.
   Only with separate approval remove that branch and verify provider-reported
   removal; separately approve deletion of each exact provenance-verified Clerk
   user and verify absence. Preserve evidence and unresolved orphans; do not
   delete protected users, search/delete by email, bulk-delete, bypass a ledger
   lock, or apply shared fixture cleanup to marketplace dependencies. Branch
   removal does not prove immediate erasure from provider backups.

Exact-ID run-scoped deletion is a **proposed** alternative to needing a
complete inventory for *selecting deletion targets*, not an implemented
replacement for the current inventory gate or a proof that other users are
unchanged. A future change would require a separately approved design and
independent review; until then the full stable-inventory prerequisite remains.

### Objective first-run decision

Authorize only if **all** of the following pass; otherwise record NO GO:

- The missing implementation and offline tests above are complete and reviewed;
  no unconditional guard is bypassed. The staged verifier can actually
  authenticate its own evidence, not just compare caller-supplied assertions.
- Current provider evidence uniquely binds the approved Neon project/branch/
  database and each actual connection, the separate Hasura instance and its
  source, the separate metadata store and the approved Clerk Development
  instance. No production or shared database is reachable by test credentials
  or network routes.
- Before fixtures, every discovered application relation is accounted for and
  has zero visible **and hidden** rows under a complete inspection; the schema,
  cancellation migration state, `name`/`username` history and metadata match
  the reviewed deployment. After fixtures, the only application data is the
  exact verified run-owned footprint, including indirect effects.
- The runtime source and session roles are `harmonise_test_runtime`, with no
  owner, superuser, role-creation, database-creation or RLS-bypass capability
  or unapproved reachable role. Complete effective PostgreSQL and Hasura
  allow/deny policies match, including functions, columns, RLS and views.
  Actual authenticated permission and cancellation behavior remains a **test
  result**, not a pre-run pass inferred from metadata.
- A complete protected Clerk baseline and its stability are independently
  established under the current contract; exactly the approved distinct band,
  promoter and venue identities match authenticated provider evidence and
  durable same-run, same-instance creation provenance. No unresolved ledger
  operation, unknown create or protected overlap exists.
- Webhook/trigger/receiver and external effects are inventoried, isolated,
  attributable, journaled and bounded, with approved quiescence, replay and
  cleanup controls. Browser trust, Test mode and JWT assumptions have either
  been confirmed in an independently approved controlled phase or remain
  excluded from the authorized suite.
- Named operator and reviewer have approved the run, exact suites, allowed
  mutations, direct-owner SQL, recovery and separately gated cleanup. The
  verifier rechecks the approved targets immediately before use; credentials
  and evidence are private and non-production.

Passing these checks authorizes only the specifically approved isolated run;
it does not claim that live tests have passed, authorize production changes or
complete Milestone 6. The read-only permission audit and behavioral tests are
complementary, not substitutes for one another.

## Required infrastructure

After separate authorization, prepare a branch either from an independently
verified empty parent or in a separate Neon project initialized from reviewed
schema and migrations without copied application data. A branch inherited from
the shared test branch includes its data and is not acceptable. Establish the
exact project, branch, database, lineage and inventory from independent control
plane and database evidence; refuse absent or ambiguous identity information.

Use a separate Hasura instance with independently verified separate metadata
storage and a `default` source authenticated as `harmonise_test_runtime`.
Verify the source's actual server-reported project, branch, database and role,
metadata, migrations, runtime grants and JWT configuration. Never apply the
repository's full metadata to the shared hosted project: it can restore its owner
connection. Ensure network and credential boundaries prevent this instance and
the tests from accessing production or the shared test database.

Use the approved Clerk Development instance, its compatible Hasura JWT
template, and three fresh identities: band, promoter and venue. Capture a
complete independently reviewed baseline of existing IDs and every email before
creating them, including the three established accounts. Verify disjointness by
ID and case-insensitive email and retain the evidence. The registration scenario
needs a coordinated fresh band identity and must not silently introduce a fourth
or reuse an existing user.

Secrets belong in a private secret store or restricted ignored configuration,
never frontend `VITE_` secrets, the ledger, command arguments, output or logs.
A key prefix alone is not proof of the intended Clerk Development instance.

## Offline groundwork and remaining work

The marketplace suite's direct connection helper is disabled before client
construction because independent pre-connection verification is unavailable.
Its prepared identity comparison checks server-reported project, branch,
database, current role and session role, but is not proof of an independently
approved target. A future connection must verify its destination before opening
and recheck server identity before other SQL. Pooling must not reuse an
unverified connection.

The verification interface compares supplied branch, Hasura source and metadata,
runtime privileges, Clerk instance and paginated user inventory with the approved
target and ledger. Its readers must independently authenticate observations and
provide a complete reviewed privilege matrix and relation inventory; passing
caller-supplied values is not proof. In particular, a hostname or configuration
variable cannot establish Hasura metadata storage or source identity. The ledger's
approval UUID is only a reference, not evidence that approval was granted.

The Neon branch reader uses the authenticated read-only project, branch and
branch-databases endpoints from Neon's v2 API. It checks project and branch IDs,
the approved parent relationship and the named database's branch association.
It can be used as the verifier's `branch` reader, but is not wired to a live
runner. The API evidence does not establish that the parent was empty when the
child was created, that the child is empty now, or that a PostgreSQL connection
or Hasura source uses that branch. Those require independent evidence. The
reader accepts an API key from its caller, and must only be supplied from a
private configuration or secret provider; it sends the key only to the fixed
Neon API origin and rejects redirects.

#### Database isolation and content evidence: implemented boundary

The verifier now refuses before invoking any reader while live tests are
disabled. In offline tests with that guard mocked, it invokes its branch reader
and compares project, branch and, for an empty-parent origin, parent ID
**before** invoking its database reader. An error or mismatch prevents that
invocation. This ordering is not proof that the supplied reader is authentic:
the interface still accepts caller-supplied readers and the runner does not wire
them. The real database connection helper remains unconditionally disabled
before client construction.

`createNeonDatabaseEvidenceReader` performs the authenticated project, branch,
parent and database reads, retaining the provider database ID, then uses Neon's documented
[list branch endpoints](https://neon.com/docs/reference/api/branches/list-project-branch-endpoints)
API. It rejects duplicate database names or IDs and checks each reported
endpoint's project, branch, ID, host, type and disabled state, rejecting missing
or ambiguous entries. It rejects an omitted parent rather than treating it as
proof that a branch has no parent, so a root-branch target needs a separately
reviewed provider-backed root identity contract. `createNeonEndpointReader`
returns only the endpoint portion of this evidence. Neither opens a
database connection, validates TLS/SNI, establishes which endpoint a connection
uses, or proves that a hostname uniquely binds a connection throughout its
lifetime. Neither is wired to a live runner. The reader's fetcher is injectable
for tests; mocked responses are not provider evidence.

The direct connection helper additionally rejects an owner target and refuses
to return a connection even if the global live guard were later removed and its
SQL identity fields happened to match. The existing PostgreSQL custom settings
are not a provider identity attestation: PostgreSQL accepts placeholders for
arbitrary [two-part custom settings](https://www.postgresql.org/docs/current/runtime-config-custom.html).
No trusted server-side branch identity or TLS/SNI connection binding has been
implemented. Do not remove either refusal until that binding is established.

#### Neon SQL connection identity investigation

**Decision: a sufficient connection-binding contract is not established yet.** The
following facts establish a possible operational chain, not a provider-signed
attestation of the PostgreSQL backend serving a particular connection:

| Evidence | What it establishes | Limitations |
| --- | --- | --- |
| Authenticated Neon API project, [branch](https://neon.com/docs/reference/api/branches/get-project-branch), [databases](https://neon.com/docs/reference/api/branches/list-project-branch-databases) and [endpoints](https://neon.com/docs/reference/api/branches/list-project-branch-endpoints) | At the time of those separate reads, Neon reports the project, branch and parent, database ID/name, and endpoint ID/host/branch association. | The reads are not an atomic snapshot or an attestation of any particular SQL socket. The existing readers are not connected to the SQL helper. Missing parent evidence, including for a root branch, fails closed. |
| PostgreSQL [`current_database()` and session/current user](https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-SESSION) | The server reports the database name and session/effective role for that session. | Names can occur on different branches. They do not establish Neon project, branch or endpoint. The documented PostgreSQL [`pg_database.oid`](https://www.postgresql.org/docs/current/catalog-pg-database.html) is a catalog row identifier; no provider contract was found equating it with the Neon API database ID. |
| `current_setting('neon.project_id', true)` and `current_setting('neon.branch_id', true)` | At most, values observed in that session. | No Neon contract was identified establishing them as available, immutable provider identity. PostgreSQL accepts placeholders for [two-part custom settings](https://www.postgresql.org/docs/current/runtime-config-custom.html); a matching value is not proof of origin. |
| [TLS certificate verification](https://neon.com/docs/connect/connect-securely) and [SNI routing](https://neon.com/docs/connect/connection-errors#the-endpoint-id-is-not-specified) | With a trusted CA and hostname verification, TLS authenticates the peer for the chosen hostname. Neon states that its proxy routes using the endpoint ID in SNI. Its API reports which branch owns an endpoint. This combination can support **operational** binding when the client, proxy, provider routing and control plane are trusted. | The hostname and SNI originate at the client; a matching certificate does not itself attest a project, branch or database. Neon also documents endpoint selection through connection options or password syntax. Merely checking a configured URL, DNS result, certificate, or SNI string is insufficient. The cited documentation does not supply a per-session signed backend identity or establish the required behavior under conflicting routing inputs and concurrent control-plane changes. |
| Socket and session lifetime | Neon documents a [direct connection](https://neon.com/docs/connect/connection-pooling) as a dedicated continuous Postgres session; its pooler uses transaction pooling. | Neon terminates TLS at its proxy, so server-side `pg_stat_ssl` describes the proxy-to-compute connection, not the client's TLS. A pooled client can use different backends across transactions. [Endpoint update](https://neon.com/docs/reference/api/endpoints/update-project-endpoint) documents a deprecated branch reassignment field, and [reset from parent](https://neon.com/docs/guides/reset-from-parent) can replace branch contents while connection details remain unchanged. Identical endpoint and database names before and after a reconnect do not establish unchanged data provenance. |

The required alternative is either **(1)** a provider-authenticated,
non-replayable identity or attestation bound to the exact SQL connection and
its selected project, branch, endpoint and database, with a documented
verification and lifetime contract; or **(2)** a reviewed operational binding
architecture with all of the following:

1. A trusted connector obtains fresh provider-authenticated project, branch,
   database and endpoint evidence itself, selects the approved *direct*
   endpoint, and refuses ambiguity. It constructs and owns the client and
   socket rather than accepting an arbitrary client, URL, TLS callback or
   caller-supplied identity. It forbids alternate endpoint-routing parameters,
   password-embedded routing, unreviewed proxies and pooled routes.
2. Before credentials or inspection SQL are sent, the connector enforces a
   trusted CA chain and hostname verification for that provider-discovered
   host, sends the corresponding SNI on that same socket, and fails closed on
   any TLS or routing uncertainty. The trust model explicitly relies on the
   authenticated Neon proxy routing that SNI to the discovered endpoint; obtain
   a provider contract covering conflicting inputs and route stability. Do not
   treat `sslmode=require` alone as hostname verification. The
   [node-postgres SSL documentation](https://node-postgres.com/features/ssl)
   also warns that connection-string SSL parameters can replace an explicit
   SSL configuration.
3. Enforce an independently verifiable control-plane exclusion window over
   endpoint reassignment/deletion, branch reset/restore and database
   drop/recreation, or obtain an equivalent provider-backed lease/generation
   mechanism. Define how the exclusion is acquired, verified and released,
   including administrators and automation. Re-reading the API before and after
   a connection is useful for detecting drift but cannot rule out an
   intervening change and reversal.
4. On that same dedicated connection, check the database name and both session
   and effective role before inspection. The inspector and application runtime
   need separately bound connections with their respective approved roles.
   Define how the provider's database ID is tied to the selected database and
   how drop/recreate is excluded; do not assume an API ID equals a PostgreSQL
   OID. Do not send application-data inspection queries until all checks pass.
5. Bind the verification result to the actual live socket and its exclusion
   window. Close on disconnect, reset, change, error or expiry; a reconnect,
   new connection or route must repeat the complete verification. Establish
   how concurrent inspection and test writes are controlled. Separately prove
   branch origin and data isolation: identity alone proves neither emptiness nor
   absence of copied data.

Neither alternative, the control-plane exclusion, nor a provider guarantee for
the complete binding is presently implemented or independently verified.
Offline mocks cannot establish these live/provider properties. The global live
guard and the direct helper's unconditional refusal remain in force; no SQL
inspection or live suite is enabled by this investigation.

The existing inventory comparator now requires exactly the 15 application
tables created by the checked-in active migrations, and a zero count for each;
it rejects missing or extra table names and counts. This checks only the
**supplied** names and counts. There is still no catalog or row-count reader,
no inspection of unexpected non-table objects, no migration/schema definition
verification, no proof that RLS or permissions did not hide rows, and no
consistent/quiescent snapshot. The list assumes all checked-in migrations and
must be reviewed when those migrations change; it is not evidence that they
were applied. An asserted `reviewedEmpty` or `reviewedSchemaOnly` is likewise
not proof that the parent was empty at the child's branch point or that data was
not copied. For an empty-parent origin, independently recorded evidence must
establish that the parent was empty **before** the child was created and tie
that evidence to the creation point. Alternatively, use a separately provisioned
project whose reviewed schema and migrations were applied without copying
application data, supported by independent provisioning evidence. A current
parent scan cannot establish historical contents. No parent content or runtime
privilege inspection has been added.

Consequently this is **not a completed independent database-content
verification** and cannot authorize a connection or live test. Complete it only
after establishing a provider-backed endpoint-to-connection binding with
verified TLS/SNI and connection lifetime/revalidation, an independently
verifiable origin at branch creation, a reviewed schema/migration/object and
privilege policy, and a suitably privileged read-only inspector that can see all
rows, including those otherwise hidden by RLS. A current parent scan alone
cannot establish the contents of the historical branch snapshot. The connected
inspector's credentials and the runtime role's connection must each be
separately authenticated; a restricted runtime role may not be able to inspect
all data. Maintain the live guards and stop on missing or ambiguous evidence.

The Clerk readers use a secret supplied by the caller from private configuration
or a secret provider. They send it only to Clerk's fixed API origin, refuse
redirects, sanitize transport errors and do not persist responses. The legacy
configuration calls this secret `CLERK_SECRET_KEY`. The authenticated read-only
`GET https://api.clerk.com/v1/instance` returns the current instance's `object`,
`id` and `environment_type`; the instance reader rejects missing or unknown
fields, and the verifier compares the returned ID with the approved ID and
requires `development`. The official
[Clerk Backend API specification](https://github.com/clerk/openapi-specs/blob/main/bapi/2024-10-01.yml)
documents the endpoint, its bearer authentication and the `Instance` schema.
The readers request API version `2024-10-01` via `Clerk-API-Version`; a
credential lacking access fails closed.

The fixture reader performs an authenticated read-only
`GET https://api.clerk.com/v1/users?email_address=...`, the lookup already used
by [`clerkTokens.ts`](../../backend/hasura/clerkTokens.ts). It checks that
exactly one user is returned and that its primary email ID resolves to the
requested address. The user-list reader uses unfiltered `GET /v1/users` with
`limit`, `order_by=+created_at` and `starting_after` set to the last user ID,
ending only on a short page. This follows Clerk's
[user-list pagination contract](https://clerk.com/docs/reference/backend/user/get-user-list#retrieve-every-user).
Both readers validate user IDs and all email addresses and require a resolvable
primary email; consequently a user without one blocks verification. The
verifier detects duplicate IDs across pages, compares every observed nonfixture
ID/email pair against the protected baseline, and independently compares the
three fixture lookups with the inventory and ledger.

**A paginated list is not a proven complete, stable snapshot.** Clerk documents
that concurrent sign-ups can be missed and suggests pausing them or another
pass; deletion or email changes during enumeration also undermine a baseline.
Even matching repeated passes cannot prove no transient change occurred. No
authenticated, independently verifiable quiescence or transactional snapshot
contract has been established here, and caller-supplied `baselineComplete` is
not such proof. Authorization therefore still fails unconditionally on Clerk
inventory stability as well as the existing Hasura blockers. Before live use,
obtain a provider-backed stable complete snapshot or an independently verifiable
quiescence mechanism covering creation, deletion and email changes; capture and
review the complete baseline and maintain that protection through the test
window. The readers implement the verifier interfaces but are not wired into the
disabled live runners. A matched fixture, key prefix, email, mock response or
operator assertion does not prove live instance identity or inventory stability.

### Clerk inventory completeness: investigation and proposed procedure

This is a future procedure, **not an authorization or implemented control**.
No live request was made for this investigation.

| Interface | Published behavior | Completeness limitation |
| --- | --- | --- |
| `GET /v1/users` without `pagination=cursor` | The [Backend API specification](https://github.com/clerk/openapi-specs/blob/main/bapi/2024-10-01.yml) describes an array of users. The [SDK list documentation](https://clerk.com/docs/reference/backend/user/get-user-list#retrieve-every-user) specifies a limit of 1–500 (default 10), a last-user-ID `starting_after`, and a short last page. The ID cursor requires `created_at` order, with offset absent or zero; keep all other parameters fixed. The default order is descending; the current reader requests ascending and 100 per page. | This is cursor-based navigation, not a documented transaction or snapshot. Clerk says a deleted cursor user causes HTTP 422 and sign-ups can be missed. Restarting after 422 does not restore a consistent snapshot. The documentation does not establish a tie-breaking or snapshot guarantee sufficient to prove a complete inventory under changes. |
| `GET /v1/users?pagination=cursor` / [`searchUsers()`](https://clerk.com/docs/reference/backend/user/search-users) | Returns a `data` array and opaque cursor with next/previous position and `has_next_page`; it supports all documented orders and limits 1–500. Its cursor is not the last user ID used by the existing reader. | Clerk explicitly describes these search results as eventually consistent: recent creates, updates and deletions can be missing from results, ordering and counts. Paging is not a stable snapshot; Clerk says exports may miss users who sign up or change. Do not mix the two cursor contracts. |
| `GET /v1/users/count` and [`getUserList()`](https://clerk.com/docs/reference/backend/user/get-user-list) | The unfiltered authenticated count endpoint returns a `total_count` object; the SDK list returns `data` and `totalCount` and fetches a count separately. The current raw list reader does **not** retrieve a count. | No atomic relationship between the raw count endpoint and list pages, nor a snapshot or freshness bound, is established by the published contracts. Equal counts cannot detect substitution of one user for another or changed emails; a mismatch is grounds to stop, not proof of the cause. |
| Cursor search `remaining_count=exact` | On the first unfiltered search page, this requests a count of all matches; smaller thresholds provide exact or lower-bound counts. | Clerk says the count is computed separately, may differ slightly from the paged results, and is subject to eventual consistency. An exact count can time out with 422. It is not a snapshot token. |

Two scans with identical ID sets reduce the chance of an unnoticed change but
do not independently prove completeness: both can omit the same user, a
create/delete pair can preserve the count, and email or primary-email changes
can leave IDs unchanged. Even equal full ID/email/primary-email sets and counts
cannot establish that a transient change did not occur. A controlled no-mutation
window makes repeated scans useful **only under independently established
assumptions** that all user and email mutations are blocked, all in-flight
mutations have drained, and provider listing/count data have reached and retain
complete, consistent visibility. Clerk's cited contracts do not establish an
enforceable window, an eventual-consistency bound, or a snapshot under those
conditions. No existing configuration, ledger flag, operator assertion, audit
log, or pair of scans is proof of those assumptions.

Under the **current inventory-based safeguards**, before destructive testing
can be considered, obtain from Clerk either an
authenticated, documented snapshot/export with complete IDs and all email
identifiers, or documented consistency and visibility guarantees plus an
independently verifiable way to enforce and continuously monitor a quiescence
window. The control must cover self-service and administrator changes, API keys,
automations, integrations and provider-side changes, including user creation,
deletion and all email/primary-email changes. It must account for in-flight work,
revoked but outstanding credentials and audit gaps. A signup restriction alone
is insufficient. No such mechanism or provider guarantee has been established.

If that prerequisite is obtained and separately reviewed, a future implementation
should follow this sequence:

1. Authenticate `GET /v1/instance`, compare the returned instance ID with the
   independently approved ID, and require `development`. Establish the enforced
   no-mutation window and its authenticated evidence before collecting the
   pre-fixture protected baseline. Record the window boundaries and the approved
   evidence privately, without secrets or tokens.
2. With the window continuously enforced, read an unfiltered count and execute
   two full, independent forward scans using one documented pagination contract,
   fixed version, filters, order and page size. Count again around the scans.
   Validate response shapes, termination, cursor progress, unique IDs, all
   addresses and primary-address associations. Require both full ID/email/
   primary-email sets and all counts to match, including unique-user count.
   Treat these as additional consistency checks, not as the source of the
   snapshot/quiescence guarantee.
3. Independently review and privately retain the protected baseline, including
   established accounts. Any separately approved fixture creation must occur
   in a controlled, journaled transition: suspend destructive testing, record
   the exact changes, re-establish and verify the window, and repeat the scans
   and count checks. Require the new inventory to equal the baseline plus
   exactly the three approved fixtures, with no overlapping IDs or emails.
4. Maintain the control and check its evidence through the destructive test
   window and any separately approved cleanup. If a necessary operation changes
   users or emails, stop destructive testing and re-establish the control and
   repeat verification before resuming.

Fail closed on unavailable or insufficient credentials, wrong instance or
environment, unverifiable or interrupted control, mutation or audit gaps,
provider inconsistency, any 422 or other request failure, malformed responses,
missing/duplicate users, repeated or invalid cursors, unfinished scans,
count/set/address/primary-email mismatches, unexpected fixtures or protected
overlap. Retain private evidence and unresolved ledger entries for review.
The existing ledger's `baselineComplete` is an assertion, not the required
provider or control evidence; the current verifier performs one scan, has no
count or window reader, and remains unconditionally disabled. The future
procedure therefore cannot currently be executed by the test runners.

### Assessment: exact-ID Clerk cleanup without a complete inventory

**Recommendation: conditionally viable for Clerk deletion only; not ready to
replace any current safeguard.** A complete Clerk inventory is not inherently
needed to select a deletion target if each eligible ID is proven to have been
created by this exact run in the independently verified Development instance,
and deletion is restricted to that ID. A run-specific email, an ID merely
present in a ledger, or a successful lookup does not prove that provenance.
There is no safe automatic cleanup of an unknown ID. This alternative needs a
separately approved design, implementation and independent review before the
existing inventory requirement or fail-closed gates could change.

This conclusion does **not** make all destructive tests safe without their
other isolation checks. In particular, a mistaken Hasura permission could make
the broad `delete_user_accounts(where: {})` assertion delete every database
account accessible to it, regardless of which Clerk IDs cleanup later selects.
The disposable Neon branch must be independently verified empty and isolated
from protected accounts; database permissions, triggers, external effects and
other live-test safeguards remain necessary. Nor does exact-ID deletion prove
the absence or unchanged state of every other Clerk user.

#### Required future guarantees

- Authenticate the actual Clerk instance with `GET /v1/instance`, compare its ID
  to the independently approved instance and require Development before
  creation, verification or deletion. Bind every creation and cleanup record
  to that instance, the approved run and its operation. Recheck before cleanup;
  prefixes, domains, email addresses and configuration values are not proof.
- Before each creation, durably record a unique run/operation intent in a
  private, tamper-resistant ledger. On a confirmed provider response, persist
  the returned exact user ID, operation outcome, role and provenance before
  any further mutation or test can proceed. Bind the ID to the provider
  response and operation, not merely a caller-supplied identity entry. Preserve
  all evidence and account for a crash between provider success and fsync:
  no client-side journal can atomically commit with Clerk. Obtain a documented
  provider correlation/idempotency or audit mechanism capable of resolving
  that gap, or leave the operation unresolved and its potential user undeleted.
  Such a mechanism has not been established here.
- Maintain a separately verified protected set containing at least the three
  established accounts, with their exact IDs and all known email identifiers.
  Reject collisions by ID or case-insensitive email and reject pre-existing,
  reused or otherwise unproven identities. The positive created-by-this-run
  allowlist, not the known protected set's completeness, is the safety boundary
  for unknown users. Resolve changes in the protected set and prevent fixture
  identity reassignment; independently verify the provider's ID uniqueness and
  non-reuse guarantees needed by the design.
- Permit only one exact recorded ID per delete request using Clerk's
  [authenticated `DELETE /v1/users/{user_id}`](https://clerk.com/docs/reference/backend/user/delete-user)
  after a separate approval and an authenticated
  [exact-ID read](https://clerk.com/docs/reference/backend/user/get-user).
  Verify the instance, immutable creation provenance, current intended identity
  and protected-set disjointness. No bulk deletion, unscoped search, email-based
  deletion, or adoption of a matching email. Missing, changed or conflicting
  evidence blocks deletion; a matching current email is only a cross-check.
- Journal deletion intent before the request and persist each result; verify
  each exact ID's absence using a documented not-found response while also
  establishing that authentication and instance access still work. A timeout,
  transport error, ambiguous provider response, permission error or crash is
  not success or absence. Stop, preserve the ledger, and reconcile using
  authoritative exact-ID/provider evidence before any retry. Do not retry
  creation or deletion blindly. Indeterminate creation with no ID is an
  unresolved orphan risk, not permission to search and delete by email.
- Quiesce clients, account for sessions and outstanding JWTs, and independently
  inspect and control Clerk webhooks, retries, automations and downstream
  provisioning/deletion effects. An exact Clerk ID does not constrain the
  effects of a webhook or protect unrelated database rows. Verify cleanup
  dependencies and preserve the separate branch-removal and post-cleanup
  checks; do not apply the shared-branch account/profile cleanup procedure to
  marketplace records.

#### Current paths and gaps

| Path | User and session effects; required changes |
| --- | --- |
| [registration.live.spec.ts](../../frontend/e2e-live/registration.live.spec.ts) and [RemoteAuthPage.tsx](../../frontend/components/RemoteAuthPage/RemoteAuthPage.tsx) | Browser `signUp.create` starts a signup, and either it or `attemptEmailAddressVerification` can complete it. The app checks the SDK's `createdUserId`, then activates `createdSessionId`; authentication can immediately trigger account provisioning. The suite now calls the gated journaled signup interface instead of clicking Join itself. It holds the configured GraphQL requests until authenticated provider read-back and ledger verification finish, obtains account tokens from the browser session rather than looking up an ID by email, and requires a verified first registration before the second browser session. Its session, webhook and downstream effects are not fully journaled. A crash can still leave an unknown user. |
| [liveBackend.live.ts](../../backend/hasura/liveBackend.live.ts) | Uses existing identities looked up by email and creates/revokes Clerk sessions through `clerkTokens.ts`; it provisions/edits database accounts and runs the broad database deletion-denial probe. It does not create or delete Clerk users. Bind all identities and session lifecycle to proven run IDs and journal database effects; run the broad assertion only on the independently verified empty disposable database. |
| [marketplaceCancellation.live.ts](../../backend/hasura/marketplaceCancellation.live.ts) | Uses email-selected existing Clerk identities and repeatedly creates/revokes sessions; it creates and modifies marketplace database records, including via direct SQL and concurrent transactions. It reads a ledger target for the database helper but does not journal its mutations or indirect records. Bind identities, journal sessions and all database effects, and resolve the concurrent-operation and verified-connection gaps. |
| [accountProfile.integration.test.ts](../../backend/hasura/accountProfile.integration.test.ts) | Accepts caller-supplied IDs and tokens; provisions/edits database profiles and attempts cross-account updates. It does not create or delete Clerk users or prove IDs are current-run fixtures. Require verified run-scoped identities and journal the database operations before use. |
| [isolatedPermissions.integration.test.ts](../../backend/hasura/isolatedPermissions.integration.test.ts) | Accepts caller-supplied tokens and reservation IDs for read-only permission checks; it does not create or delete Clerk users. Bind all tokens, IDs and fixtures to the verified run and target. |
| [provisionFixtures.ts](../../backend/hasura/provisionFixtures.ts), [create.md](create.md) and [cleanup.md](cleanup.md) | The separate shared-test account/profile runbook describes manual Clerk user creation and exact-ID deletion; its CLI consumes a pre-populated six-user ledger and creates/revokes sessions, not Clerk users. Its older ledger, complete-baseline and database-cleanup safeguards still apply to that separate procedure. They do not prove creation provenance for the proposed disposable marketplace run. The cleanup runbook's reference to registration-test administrative transport/teardown is stale: the current test has no user-deletion teardown. |

[`clerkTokens.ts`](../../backend/hasura/clerkTokens.ts) uses exact-email lookup
before session creation, then requests a token and attempts session revocation.
It does not durably record session IDs or ambiguous session creation/revocation
outcomes. [`clerkFixtureReader.ts`](../../backend/hasura/clerkFixtureReader.ts)
is read-only and email-based; it is not a creation receipt or exact-ID cleanup
implementation. No automated Clerk user deletion was found in the live suites.

[`disposableLedger.ts`](../../backend/hasura/disposableLedger.ts) currently
requires `baselineComplete`, at least three protected IDs and a strict
three-role identity shape. Identity entries and public creation observations
alone do not establish provenance. The gated `createJournaledClerkUser` interface
checks the authenticated Development instance against the supplied approved ID,
fsyncs a run/operation intent, and uses the fixed Clerk Backend API origin for
`POST /v1/users` with a run/operation-specific `external_id`. It records the
returned exact ID and provider creation time, rechecks the instance, reads
`GET /v1/users/{user_id}`, and compares the ID, primary email, external ID and
creation time. It rechecks the instance again and persists the fixture identity
and verified transition before returning the ID. A public `appendLedger` call
cannot append a verified transition. See the official
[create](https://clerk.com/docs/reference/backend/user/create-user) and
[exact-ID read](https://clerk.com/docs/reference/backend/user/get-user)
contracts. Backend-created email addresses are normally already verified; this
is **not** a substitute for testing browser signup and email verification.

The gated `registerJournaledClerkUser` uses the real browser signup flow, not
backend pre-creation. It authenticates `GET /v1/instance`, obtains the browser
SDK client ID, and uses `GET /v1/clients/{client_id}` to require a client with
no sessions or prior signup. It fsyncs a run-scoped intent before clicking
Join. Once the verification form appears, it obtains the signup ID from the
SDK and independently checks that the authenticated client response names that
ID. The authenticated `GET /v1/sign_ups/{id}` must describe the same pending
signup, expected email, unverified email field and no created user or session.
The client and signup IDs are then journaled before submitting the test code.
On completion, the authenticated signup response supplies `created_user_id`;
the interface first persists it as `registration-user-observed`, an unverified
candidate bound to the run, operation and instance. It cannot authorize cleanup.
Two authenticated exact-ID user reads must match that ID, the fixture email,
creation time, and verified `email_code` identification, with instance checks.
Only after persisting the identity and verified provenance does the interface
release GraphQL requests held at the configured endpoint. Failures or
interruptions leave the attempt unresolved and abort held requests. The second
browser test cannot start without the first test's verified ID. No email lookup
selects a user for this flow or its cleanup prerequisite.

The [Clerk Backend API specification](https://github.com/clerk/openapi-specs/blob/main/bapi/2024-10-01.yml)
documents the client, sign-up and user reads and their fields. This design
trusts the test process and the fresh Playwright browser context to report their
own SDK client and signup IDs; an arbitrary caller or process able to forge
browser observations or rewrite the private ledger is outside that trust
boundary. The provider reads cross-check those IDs but do not independently
attest the local browser process. Clerk's documented API does not guarantee
that a completed signup remains readable indefinitely or that the browser SDK
global and client linkage have the expected timing. Missing, changed or
unavailable evidence fails closed, including immediately completed signup
without a pending email-verification step. These assumptions have only been
tested with mocks; real provider behavior and API permissions remain
unverified. A lost response or crash before recording the ID can still leave
an orphan, never eligible for cleanup.

The suite expects `HARMONISE_DISPOSABLE_LEDGER_PATH` (an absolute private
ledger path) and `HARMONISE_DISPOSABLE_CLERK_INSTANCE_ID` (the separately
approved instance ID). Neither is a credential or proof of approval. The
existing live configuration still targets the legacy shared Hasura project and
is not an approved disposable configuration. Do not remove any live guard to
try this integration. The GraphQL hold covers only the configured endpoint;
Clerk can create or activate a session and invoke webhooks before ledger
verification, and other indirect or alternate routes are not controlled. Those
effects and all other disposable-isolation prerequisites remain blockers.

### Browser registration: timing, trust and downstream effects

This assessment is based on repository code and public provider documentation,
not inspection of the deployed Clerk instance or a live registration.

#### Provider timing and recovery

- After submitting the verification code, the current interface polls the
  authenticated exact signup ID every 250 ms **only** while its status is
  `missing_requirements`. The nominal deadline is 30 seconds; each Clerk request
  has a separate 15-second abort signal. The loop checks the deadline after a
  pending response, not before a request or a completed response, so it is
  **not a hard 30-second wall-clock limit** and can accept completion after it.
  Browser waits and other API calls have separate timeouts. Do not rely on this
  deadline to bound all side effects or use it as evidence that no user exists.
- Clerk's published API contract does not establish a read-after-write
  visibility guarantee or a maximum time for the exact signup or user reads.
  A successful verification can therefore be followed by unavailable, stale or
  otherwise unexpected evidence; this possibility does not prove that any
  particular error is transient. A failed request, including 404, 429, timeout,
  insufficient permission or malformed data, fails immediately. Exact-ID user
  reads are not retried. The
  [rate-limit documentation](https://clerk.com/docs/guides/how-clerk-works/system-limits)
  specifies a per-instance Backend API limit and `Retry-After` on 429; this
  interface does not currently honor that header or retry it.
- If a valid completed-signup response supplies an ID, the ledger now fsyncs
  `registration-user-observed` **before** the first user read. It is not a
  successful creation proof: an error, interruption or failed read leaves the
  operation unresolved and ineligible for cleanup. A failed append can leave
  only the earlier intent or registration-started record. A crash or lost
  response before the candidate is durable can still leave an unknown orphan.
  No new registration is allowed in the unresolved ledger; no automatic
  recovery, creation retry or deletion is implemented.
- On uncertainty, stop the run, quarantine sessions and side effects, preserve
  the private ledger and any lock without editing either, and escalate for
  separately authorized investigation. A candidate ID or recorded signup ID
  can guide a read-only investigation against the independently authenticated
  Development instance, but neither proves ownership or authorizes cleanup.
  Never infer a target from email, repeat creation blindly, discard the lock,
  or manually mark provenance verified. A provider-success/local-fsync gap
  cannot be reconciled automatically by the present implementation.

Offline tests cover pending-then-complete polling, rate limiting, a missing or
timed-out first user read, failed candidate persistence and ineligibility; mocks
do not establish live consistency. A future reviewed implementation can add a
strict overall deadline, bounded read-only retry/backoff, cancellation and
provider-backed recovery, but must preserve unresolved state, exact-ID
provenance and rate limits. A retry or two matching reads cannot itself prove a
provider consistency guarantee or bind an unknown user to a run.

#### Browser trust and verification

- [Clerk Device Trust](https://clerk.com/docs/guides/protect/device-trust) is
  conditional: it applies to password sign-in on an untrusted device when
  enabled, a verified contact is available, MFA does not take precedence, and
  the user is not bypassed. The documented response may be
  `needs_client_trust`; older applications without the Device Trust Status
  update may receive `needs_second_factor`. The app handles
  `needs_client_trust` by requesting `email_code` but rejects
  `needs_second_factor`, and does not select among supported factors. The
  second-browser test unconditionally expects a device code; it can fail when
  no challenge occurs or another factor is required. Its comment is an
  assumption, not evidence that every new browser requires that code.
- [Test email addresses](https://clerk.com/docs/guides/development/testing/test-emails-and-phones)
  use the `+clerk_test` subaddress and code `424242` only with Test mode and an
  enabled email-code flow. Development instances enable Test mode by default,
  but it can be disabled; Test mode may also be enabled in Production, so it is
  not proof of Development. Verify the actual instance identity and
  environment independently, as well as Test mode, required signup fields,
  password and email-code settings, factor availability, MFA, Device Trust
  status/update and bypass settings. Do not depend on real email delivery.
- Clerk's [Playwright guidance](https://clerk.com/docs/guides/development/testing/playwright/overview)
  recommends short-lived instance-specific Testing Tokens to bypass supported
  bot protections. This suite has neither `@clerk/testing` nor token setup;
  automation can encounter bot challenges. Testing Tokens do not establish
  Development identity or guarantee a particular Device Trust or MFA outcome.
  Any token integration or setting changes require a separate reviewed design
  and authorization; keep tokens out of logs, traces and persisted artifacts.

Before any authorized live registration, review the actual Development
instance settings and API access, then separately authorize a controlled test of
the fresh client, pending signup, completed signup, exact-ID read-backs,
verified email and both same-browser and fresh-browser sign-in paths. Validate
the actual provider response shapes, timing and session lifecycle without
relaxing the ledger. Amend the disabled test offline to handle or deliberately
assert the applicable challenge instead of assuming it. Unexpected MFA, bot
challenge, missing factor, immediate completion, API denial, unmatched identity
or unavailable evidence must stop the run.

#### Webhooks and other side effects

The repository search found no Clerk webhook handler; checked-in legacy Hasura
metadata has empty action and cron-trigger lists. Neither establishes the
deployed endpoint subscriptions, Hasura metadata, database triggers or external
integrations. Clerk's [webhook documentation](https://clerk.com/docs/guides/development/webhooks/overview)
describes user and other event types, asynchronous delivery, retries, duplicate
and out-of-order events, and replay. Actual enabled `user.created`,
`user.updated`, `user.deleted`, session or other events and all their receivers
remain unknown. Receivers may write databases, send messages or cause other
external effects; delayed creation events can recreate records after cleanup.

Even without webhooks, [`RemoteApp.tsx`](../../frontend/RemoteApp.tsx) can
provision an account after session activation; the
[`accountProfileStore.ts`](../../backend/hasura/accountProfileStore.ts)
mutation inserts `user_accounts`, `profiles` and a role profile. The configured
GraphQL hold is not a global network or webhook barrier, and session activation
can precede verified provenance. Checked-in cascade definitions and trigger
code cannot establish the deployed database's full effects. Neither sessions
nor indirect writes are completely journaled for this run.

Before authorization, independently inventory the actual Clerk subscriptions,
delivery/replay queues, every receiver and downstream destination, deployed
Hasura events/actions and database triggers/functions, and external services.
Demonstrate isolation from production and protected data, containment of
unexpected side effects, exact run/instance/user attribution, and a reviewed
record of every created or modified resource. Require idempotent and
order-aware handling, replay controls or equivalent protection against delayed
recreation, and an independently verified quiescence/drain and cleanup plan.
Signatures establish event authenticity, not run ownership. If any receiver,
queue, destination, effect or cleanup outcome is unknown or cannot be bounded,
stop; do not delete by email or use a shared-environment cleanup procedure.

Offline work can test journal transitions, route coverage, failure behavior and
mocked event deduplication/reordering once an approved design exists. It cannot
prove deployed subscriptions, reachability, actual side effects or delivery
behavior. Those need independently verified configuration evidence and
separately approved controlled live observations after the remaining Clerk
inventory, Hasura identity/metadata storage, Neon isolation, mutation
journaling and cleanup blockers are resolved. No live suite is authorized now.

The gated `assertClerkCleanupEligible` checks a single exact ID against that
run, instance, protected set, verified record and a fresh authenticated
instance and exact-ID read. For browser signup it also re-reads the exact signup
and checks its created user ID. This is only a provenance prerequisite: it does not
authorize or perform deletion, journal cleanup, or establish that the wider
environment is isolated. Missing evidence, identity mismatch, failed
persistence or ambiguous creation leaves the operation unresolved. Never retry
blindly or adopt an ID found by email. The implementation uses caller-supplied
in-memory credentials only at the fixed Clerk API origin, refuses redirects,
and does not persist the credentials or password.

The ledger fsyncs each append and rejects interrupted lines. Its private lock is
synced before writing; if a write or its fsync fails, the lock remains and
blocks reads and writes for review. A stale lock or interrupted write requires
manual investigation, not automatic removal or reconciliation. This is not a
cryptographically tamper-resistant ledger: its safety assumes trusted code and
a private directory inaccessible to other principals; a process with the same
user's file access can rewrite or forge records. The API's approved ID is a
comparison input, not independent evidence that approval was granted. Before
live use, establish and enforce the approval, file integrity and provider ID
uniqueness/non-reuse assumptions independently. Clock disagreement can reject
valid creation timestamps; it must not be bypassed.

[`journaledMutation.ts`](../../backend/hasura/journaledMutation.ts) is not
wired into the suites: it writes intent, appends returned entries and records
unknown outcomes, but cannot eliminate the provider-success/local-write crash
gap. Its operation `records` are fixed at start, and reconciliation of a
confirmed-applied operation requires those IDs already recorded; a newly
generated unknown Clerk ID cannot simply be reconciled as applied. The Clerk
interface does not reconcile unknown outcomes, and no provider-backed recovery
or per-user deletion verification is implemented. A crash after provider
success but before durable observation can leave an unknown orphan; leave it
unresolved. Other live suites do not use the interface or enforce its entries.
The creation and eligibility APIs also call the unconditional live-test guard,
so none can run against live services.

Clerk documents signed [`user.created` webhooks](https://clerk.com/docs/guides/development/webhooks/overview)
with an instance ID, user ID and event timestamp, and a
[`verifyWebhook`](https://clerk.com/docs/reference/backend/verify-webhook) helper.
The event is asynchronous, can be delayed, duplicated, reordered or never
delivered. Signature verification establishes event authenticity, not by itself
that a particular run caused that creation. A future design must independently
bind a verified provider event to a durable run operation, handle replay and
the provider-success/local-write crash gap, authenticate Development instance
identity, and establish protected-user disjointness. No webhook listener,
signing secret or webhook-based browser correlation mechanism has been added.
Do not treat an observation, matching email, caller-supplied event, or offline
mock as proof of creation.

The existing verifier still demands the complete baseline and ends in an
unconditional refusal. Exact-ID cleanup is a proposed alternative safety model,
not evidence that the present configuration satisfies it. Live runners and
automatic cleanup remain disabled.

The Hasura source probe is blocked before any network request by the live-test
gate. Its prepared requests use the documented
[Config API](https://hasura.io/docs/2.0/api-reference/config/),
[metadata export](https://hasura.io/docs/2.0/api-reference/metadata-api/manage-metadata/#metadata-export-metadata),
and [read-only SQL](https://hasura.io/docs/2.0/api-reference/schema-api/run-sql/).
It checks authentication configuration, rejects multiple sources or unverified
alternate routing, and compares one source connection's server-reported identity
and session role. It does not retrieve the actual Hasura Cloud project identity,
locate its metadata database, establish PostgreSQL role privileges, or verify
Hasura row permissions. These APIs do not expose enough evidence to establish
all of those facts; environment-variable references and hostnames cannot fill
the gap. A single query also does not establish the identity of every pooled
connection, and the Neon identity settings may be unavailable.

## Hasura verification: evidence and prerequisites

This section is an offline assessment, not authorization to connect. The
existing hosted **shared** test project is not the disposable target. The
[README](../../README.md#live-test-environment) records that its source was
switched to `harmonise_test_runtime`; that historical statement is not current
evidence about a future disposable instance. The checked-in
[source metadata](../../hasura/metadata/databases/databases.yaml) instead refers
to `HASURA_GRAPHQL_DATABASE_URL`, and a full metadata apply could restore the
owner connection. The root [CLI configuration](../../hasura/config.yaml)
defaults to localhost. Neither file identifies the currently running source.

| Fact | Authenticated interface and required access | Evidence and limitations |
| --- | --- | --- |
| Running Hasura instance | Hasura Cloud's authenticated [Projects console](https://cloud.hasura.io/projects), with an account authorized for the exact project; alternatively, a documented authenticated provider control-plane API if Hasura supplies one. | An operator can inspect the provider's project information and its endpoint mapping where the provider exposes it. No documented, machine-verifiable Cloud project-ID-to-endpoint API contract has been established here; obtain its official specification and read-only access from Hasura, or an independently verifiable provider attestation. A console screenshot, operator assertion, endpoint hostname, admin secret, `export_metadata`, and `/v1alpha1/config` alone are not sufficient for automated authorization. Do not send an admin secret until its destination is independently bound to the approved disposable project. |
| Configured source and Hasura permissions | Admin-authenticated `POST /v1/metadata`, `{"type":"export_metadata","version":2,"args":{}}`; see [Hasura metadata API](https://hasura.io/docs/2.0/api-reference/metadata-api/manage-metadata/#metadata-export-metadata). `GET /v1alpha1/config` is also admin-only; see the [Config API](https://hasura.io/docs/2.0/api-reference/config/). | Export returns a `resource_version` and metadata including sources, connection configuration, tracked objects and Hasura role permissions. The config response describes authentication settings, not a Cloud project identity or metadata database. A source may use `from_env`, dynamic files, replicas or connection routing; an exported reference does not reveal the active destination. Export may itself contain secrets, so handle the entire response as sensitive. Admin access is powerful, not a read-only credential; use only these reviewed read operations and never apply metadata. Compare the complete deployed role/row/column/function permission configuration against a separately reviewed policy; database grants do not establish GraphQL authorization. |
| Source database, role and Neon mapping | On the independently identified Hasura instance, admin-authenticated `POST /v2/query` with `type: "run_sql"` and `args: {source: "default", sql: <fixed SELECT>, read_only: true}`; see [Hasura schema API](https://hasura.io/docs/2.0/api-reference/schema-api/run-sql/). Separately use authenticated Neon control-plane reads of `GET /projects/{project_id}`, `GET /projects/{project_id}/branches/{branch_id}`, `GET /projects/{project_id}/branches/{branch_id}/databases`, and `GET /projects/{project_id}/branches/{branch_id}/endpoints`. These paths are relative to `https://console.neon.tech/api/v2` and require a Neon API key authorized to read that project. | The Hasura query reports `current_database()`, `current_user` and `session_user` for the connection that executed it. Neon reports project, branch, database and compute endpoint associations. Reconcile provider-sourced endpoint information and a verified TLS connection with the actual source configuration; do not infer a mapping from a hostname alone. The prepared `current_setting('neon.project_id', true)` and `current_setting('neon.branch_id', true)` are not established here as authoritative, unforgeable Neon identity APIs and may be absent. Reject missing or ambiguous identity. A single admin `run_sql` observation cannot prove every pooled connection or a different GraphQL role's dynamic route; inspect all configured routes and obtain an authoritative way to bind and revalidate each actual connection before use. |
| Metadata storage separation | Hasura's [server configuration reference](https://hasura.io/docs/2.0/deployment/graphql-engine-flags/reference/#metadata-database-url) documents `HASURA_GRAPHQL_METADATA_DATABASE_URL` for self-hosted CE/Enterprise; Cloud metadata storage is managed by Hasura. For self-hosted deployment, require authenticated deployment-control-plane evidence of the *effective* connection, plus separately authenticated read-only inspection of that exact metadata database and provider identity. | The metadata export is data stored in the metadata database, not proof of which database stores it. A configured variable or a successful separate connection alone does not prove which store the running process uses. Establish its actual effective project/branch/database identity and prove it differs from the application source. For Cloud, no documented API exposing the managed metadata-store identity or proving separation has been identified in this investigation. Obtain an authoritative Hasura control-plane contract or provider attestation with an independently verifiable binding to the approved project; otherwise this requirement remains blocked. |
| Effective PostgreSQL runtime permissions | Read-only PostgreSQL catalog inspection on an independently verified disposable database, using an authorized inspection login with `CONNECT` and sufficient visibility of roles and catalogs. Use `pg_roles`, `pg_auth_members`, `pg_has_role`, `has_database_privilege`, `has_schema_privilege`, `has_table_privilege`, `has_column_privilege`, `has_function_privilege`, and where applicable `has_sequence_privilege`. See [PostgreSQL access privilege inquiry functions](https://www.postgresql.org/docs/current/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE). | Enumerate all relevant existing relations, columns, exact function signatures and sequences, including unexpected objects, and compare effective access for `harmonise_test_runtime` to an approved allow/deny matrix. Include `PUBLIC`, inherited and settable memberships, ownership, role flags, schema/database access, and PostgreSQL-version-specific membership semantics. Inspect RLS policies and bypass/owner behavior, view ownership and `security_invoker`, and function owner, `SECURITY DEFINER` and dependencies; ACL results alone do not describe the effects of invoking a function or querying a view. Hasura role permissions and PostgreSQL privileges are distinct. Read-only catalog checks do not prove all generated SQL or cross-account behavior; those require later separately approved isolated tests. |

Use the existing [permission audit SQL](../../harmonise-milestone-6-permission-audit.sql)
only as a **reference**, not as a ready-to-run disposable audit: its guard is
hard-coded to the shared branch and `neondb_owner`, and its explicit object
lists are not a complete future policy. Do not run or retarget it in this task.
Any future catalog inspection must use a reviewed fixed query set in a read-only
transaction, verify the connected target before other SQL, and treat missing
objects, insufficient visibility and ambiguous role paths as failures.

### Inputs still required

- An approved disposable Hasura Cloud project identifier, independently
  authenticated provider evidence binding it to its endpoint, and the documented
  read-only Cloud API/attestation mechanism and authorization needed to retrieve
  that evidence. The repository currently has no established Cloud identity
  reader or credential contract.
- A disposable-only Hasura admin secret for the documented Config, metadata and
  read-only SQL APIs, held in a private secret provider. The existing disabled
  loader expects `HASURA_GRAPHQL_ADMIN_SECRET` in `frontend/.env.test.local`;
  a declaration exists there, but its validity and association with any
  disposable instance were not inspected. Do not reuse the shared project's
  secret.
- An approved disposable Neon project ID, branch ID, database name, compute
  endpoint(s), and a Neon API key authorized for the read-only project, branch,
  database and endpoint operations above. The existing Neon reader takes a key
  argument; it does not define an environment-variable name for that key.
- A separately scoped database inspection credential and a provider-backed
  method to authenticate the exact disposable server before and after
  connection. The legacy live suite expects `HARMONISE_TEST_DATABASE_URL`, and
  that variable is declared in `frontend/.env.test.local`; its declaration is
  not proof of its target or permissions, and the shared URL must not be reused.
- A provider-backed metadata-storage identity and its separation from the source,
  plus an approved complete runtime PostgreSQL and Hasura permission policy.
  The current ledger and verifier require metadata to be another database on the
  *same* Neon project and branch. Hasura-managed Cloud metadata may not have such
  an identity at all. Supporting Cloud therefore needs a separately reviewed
  evidence model; inventing a Neon metadata identity or relaxing separation
  without authoritative evidence is not acceptable.

The local test environment file declares the legacy Hasura admin-secret,
database-URL and public endpoint variable names; declarations do not establish
nonempty values, authority, target identity or suitability. No disposable
credentials, Cloud API permissions or provider attestation have been verified.
The [existing verifier](../../backend/hasura/disposableVerification.ts) and
[database helper](../../backend/hasura/verifiedDatabase.ts) remain fail-closed.

The verifier unconditionally refuses authorization even when all supplied
observations match. Before enabling the probe, independently authenticate the
Hasura control-plane project and bind its endpoint to that project without
disclosing the admin secret to an unverified endpoint. Independently establish
the actual metadata-store identity and the complete reviewed permission policy,
including effective runtime privileges. The documented GraphQL Engine
[configuration reference](https://hasura.io/docs/2.0/deployment/graphql-engine-flags/reference/#metadata-database-url)
states that Cloud manages metadata storage; it does not identify that storage
through the Config API. None of the probe's mocked responses establishes any
real infrastructure identity.

The journal writes intent before a mutation, can discover indirect records
asynchronously, and retains an unknown outcome on failure. Marking an unknown
operation applied requires its target records to have been recorded; this alone
does not prove the discovered dependency inventory is complete. Started or
unknown operations block subsequent journaled mutations until an operator
reconciles them. Appends use an exclusive lock directory; an interrupted process
can leave a stale lock or partial line, which must be investigated and repaired
under a separately reviewed recovery procedure. No automatic retry, cleanup or
verification of reconciliation evidence is provided. The current
one-unresolved-operation rule is incompatible with the intentional concurrency
tests and must be redesigned before those tests can run.

- Complete authenticated infrastructure readers and integrate explicit opt-in,
  configuration, verification and the ledger into every live entry point.
  Independently validate the Hasura source and metadata store, Clerk identity
  and complete baseline. Offline attestation data alone is not verification.
- Verify every direct PostgreSQL connection after connecting and before SQL,
  including concurrent connections. Check database, session/current role,
  project and branch; reject a missing or mismatched server identity. Verify
  the pre-run application-table inventory is empty, including all catalog
  relations, not merely a caller-supplied list.
- Integrate the private ledger into all tests before each mutation and record
  returned and generated IDs and dependencies afterward. Reconcile ambiguous
  calls without blind retries; design support for concurrent transactions before
  removing the gates.
- Scope permission probes to verified fixture identities. Preserve the broad
  deletion assertion, and execute it only on an independently verified empty
  disposable database containing no protected accounts.
- Coordinate registration, provisioning and token lifecycle, preserve test
  assertions and refresh/transaction behavior, and test interrupted operations,
  rollback, cleanup evidence and runner startup offline. Existing account/profile
  cleanup is intentionally incompatible with marketplace dependencies.

## Future cleanup

Quiesce all clients and integrations, revoke sessions and account for outstanding
JWTs. Record unresolved operations and preserve the private ledger. Following
separate explicit approval, an authorized operator may remove the *exact verified
disposable branch*, verify removal via the control plane, then separately
approve and delete only exact verified disposable Clerk identities. Verify their
absence and retain evidence. Do not delete marketplace dependencies to make the
existing [cleanup procedure](cleanup.md) pass, and do not disable triggers or
constraints. Branch deletion does not prove immediate erasure from provider
backups. If anything is ambiguous or fails, stop and retain the ledger.
