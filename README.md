# Harmonise

Harmonise is an early-stage London live-music booking
platform built with Vite, React Native Web and
TypeScript.

## Development

- `npm run dev` starts the app.
- `npm test` runs Vitest and Testing Library.
- `npm run test:coverage` reports test coverage.
- `npm run e2e` runs Playwright tests.
- `npm run build` checks types and builds the app.

### Native development

The iOS and Android app is isolated in `native/`; it supports Clerk
authentication and account provisioning but does not yet include the web
app's other features. It uses Expo SDK 58, React 19.3 and React
Native 0.88.2 independently of the web dependencies. Use Node.js 22.13 or
later on the 22 line, 24.3 or later on the 24 line, or 26 or later.

Copy `native/.env.example` to `native/.env.local` and set
`EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` to the publishable key for the same
Clerk instance as the web app, and `EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT`
to the reachable Hasura GraphQL endpoint. These values are included in the
app bundle: never put Clerk secret keys, Hasura admin secrets or other
credentials in Expo public variables. On a physical device, the endpoint
must be reachable from the device; `localhost` refers to the device itself.
Use HTTPS outside a controlled local development environment.

Enable Clerk's Native API, email/password sign-up and sign-in, email-code
verification, first-name collection and email-code Device Trust in the Clerk dashboard. The existing
`hasura` JWT template and Hasura identity claims described below are also
required. Native API access bypasses browser CAPTCHA challenges; review
Clerk's native abuse-protection guidance before enabling it in production.
Use a disposable Clerk and Hasura environment for initial verification.

From the repository root (the native tests use the root Vitest installation):

```sh
npm ci
npm ci --prefix native
npm run native:typecheck
npm exec -- vitest run --root native
npm run native
```

Install the current Expo Go app on an Android or iOS device, connect it to
the same network as the development machine, and scan the QR code. On a
physical iOS device, sign in to Expo Go and run `npx --prefix native expo
login` using the same Expo account. Alternatively, `npm run native:android`
opens Expo Go in a configured Android emulator, and `npm run native:ios`
opens it in an iOS simulator on macOS. These commands start Expo Go, not a
native development build.

Clerk's recommended SecureStore token cache persists the device session
across restarts. MFA, password reset and other Clerk session tasks are not
implemented in the native UI. Account provisioning reuses the existing
Hasura store after sign-in and checks for an existing account before creating
one, including on retry after an uncertain failure. Concurrent requests in
one native process share a single provisioning attempt. Exactly-once
provisioning across separate devices or the web cannot be guaranteed by
this client-side check; that requires server-side idempotency or coordination.
The existing Hasura integration and its permissions remain unverified against
a live deployment.

## Current milestone

The app shows sample band, promoter and venue profiles
and provides accessible registration and login forms.
Remote account creation and sign-in use Clerk, with
email verification for new accounts. Account usernames and
role-specific profiles are stored in Hasura over GraphQL;
public profile data is loaded from Hasura, with bundled
sample profiles shown as read-only previews when needed.
Existing localStorage accounts and profiles are not imported.
Signed-in demo users can complete their own profile using Edit profile.
Profile images, website, social and media links must use HTTP or HTTPS.
Real demo profiles show past completed events derived from local bookings
and accepted venue requests; sample profiles are marked as previews.
Band profiles display music and video links. YouTube watch, short and
embed links, SoundCloud track and set links, Spotify track, album, artist,
playlist, show and episode links, and Vimeo numeric video links can also
show a player. A visitor must choose to load each player; loading it
contacts the provider. Other URLs remain links, and provider restrictions
may prevent playback. The browser test mocks the player rather than
verifying playback with the providers.

| Requirement | Current state |
| --- | --- |
| Accounts and profiles | Clerk/Hasura account and profile integration; editable demo profiles and separately gated experimental shared editing. Sample profiles are labelled. |
| Events, applications, band bookings and venue bookings | Remote event, application, invitation, confirmed-booking, venue availability and venue-booking persistence uses active Hasura migrations and metadata. Database contracts are locally tested; permissions and persistence are not live-verified. The local demo remains browser-local. |
| Reviews, reputation and completed history | Remote reviews, calculated reputation and completed-event history use active Hasura migrations and metadata. The local demo remains browser-local; live Hasura permissions and persistence are not verified. |
| Ticketing | Shared ticket types and unpaid reservations use active Hasura migrations and metadata; local browser demos remain available. No payment processing is integrated. |
| Dashboards | Authenticated remote dashboards read role-specific event, application, booking, venue, ticket and reputation data from Hasura; local/demo dashboards remain browser-local. Shared data is not live-verified. |
| Platform | React Native Web with Vite; a separate Expo app implements native authentication and account provisioning, pending manual verification. |

Browser-local data is a demo, not shared or tamper-resistant. Shared
Hasura features have local database-contract tests but are not production
verified.
Do not use real passwords or sensitive attendee data in the local demo:
its browser storage and local account checks do not provide production
authentication or access control.

Local promoters can add ticket types with optional descriptions, prices and
quantity limits.
The event's original price remains available as General admission; older
reservations remain valid. All types share event capacity and the
four-tickets-per-email event limit. Type quantities are maximums, not
dedicated allocations; there is no editing or deletion of types yet.
Local storage is per browser and cannot enforce limits atomically across
tabs or devices. No payment is collected.

### Remaining launch work

- Assemble and verify the backend in an isolated environment, including
  migration reconciliation, permissions, session claims, concurrency,
  failure recovery and end-to-end workflows. Active migrations and remaining
  shared drafts must not be applied to production before that verification.
- Provide trusted abuse prevention and a monitored retention job, and
  complete a privacy review before collecting real attendee details.
- Band media supports opt-in YouTube, SoundCloud, Spotify and Vimeo
  players for recognised public link formats. Other links remain
  external links; provider privacy and embedding restrictions still apply.
- Native iOS and Android feature migration and verification remain pending.
  Real payment processing remains deliberately out of scope.

### Ticketing privacy preparation

This is a preliminary engineering assessment, not a completed privacy
review or legal advice. Do not collect real attendee details until the
outstanding controls and review have been completed.

- Reservations collect an attendee name and email alongside event, ticket,
  quantity, price, creation time and a reservation reference. No payment
  information is collected. Browser-local demo reservations remain on the
  device; shared reservations are stored in PostgreSQL by the active ticketing
  migration. Shared reservation recovery stores only the reference in session
  storage, keyed by event, account and a SHA-256 fingerprint of the
  configured backend URL.
  It does not store the attendee name, email or raw backend URL there. The
  fingerprint is not encryption: do not put secrets in frontend URLs.
  Backend URL changes keep references separate; a different server behind
  the same URL or a redirected endpoint cannot be distinguished. Older
  unscoped references are not retried automatically: contact the organiser
  before explicitly clearing one.
- Active Hasura permissions permit the event promoter and explicitly
  granted participants to access attendee details. The restrictions,
  revocation and protection against unrelated users still require isolated
  verification against Hasura.
- The active migration includes a function to remove names and emails 28 days
  after event start while retaining reservation records and totals. No trusted
  scheduler is configured, and browser cleanup is best-effort. Backup copies,
  logs and other exports
  need their own retention and deletion procedures.
- Before launch, identify the responsible data controller and processors,
  lawful basis, notices and process for access, correction and deletion
  requests. Review the retained records, operational logs, incident response
  and provider agreements with an appropriate privacy adviser.
- Add trusted rate limiting and other abuse controls: the per-email limit
  does not verify addresses or stop automated reservations. Verify the
  controls and monitoring in isolation before enabling public ticketing.

#### Proposed trusted ticketing operations

The gateway and deployment safeguards below are not implemented or deployed:

- Route public reservations through a trusted gateway with a shared,
  atomic rate-limit store. It must derive client identity only from a
  trusted network boundary, not arbitrary forwarded headers. The agreed
  policy is 30 requests per client IP in any rolling ten-minute period,
  across all events and including retries; fail closed if the shared store
  is unavailable. Define an escalation policy, report limit/store failures
  explicitly, and monitor abuse without logging attendee details or tokens.
- Prevent bypass of that gateway: remove direct public reservation
  mutation access and restrict the gateway's database/Hasura credentials.
  Preserve the caller's reservation reference for idempotent retries and
  ensure retries cannot be mistaken for new reservations. Review the
  gateway's authentication, failure modes and trust boundaries.
- A one-shot retention worker and an accompanying privilege draft are
  prepared below, but neither a scheduler nor monitoring is deployed.
- The gateway, shared rate-limit store, scheduler, access restrictions,
  metrics and alerts must be deployed and tested against disposable
  infrastructure. Neither the per-email cap nor the browser supplies
  trusted abuse prevention.

#### Draft ticket retention worker

The provider-neutral job runs the existing anonymisation function once and
exits. It is not scheduled automatically and has not been tested against
Neon or Hasura. Do not apply the draft to production. In a disposable
environment, after the active ticketing migration, review and apply
`hasura/drafts/007_ticket_retention_worker/up.sql`. It changes the
function to `SECURITY DEFINER` with a fixed search path. The function owner
must be a narrowly privileged non-login role with only the table and
schema access needed for anonymisation. The PGlite role test demonstrates
one column-level grant set; verify it against the deployed schema and
triggers. Audit existing function grants and role memberships before
applying the change. Never give the worker credentials membership in the
owner role or direct table access.

Create a separate login role for the worker using the provider's secure
credential mechanism, then explicitly grant it schema usage and only
`EXECUTE` on `public.anonymise_expired_ticket_reservations()`. Check that
PUBLIC, Hasura roles and other untrusted roles cannot execute the
function, and verify that the worker cannot read or modify the tables
directly. The rollback restores invoker security; revoke the worker grant
separately. Test ownership, triggers, role permissions, TLS and concurrent
operation against the disposable deployment before any launch.

On Node 24, configure `HARMONISE_RETENTION_CONFIRMATION=YES_DRAFT_ONLY`
and `HARMONISE_RETENTION_DATABASE_URL` through a secret manager or
protected environment, then invoke `npm run ticket-retention`. Do not put
the URL in source, shell history, or logs. The PostgreSQL URL must include
a database name and use TLS with a verified certificate; the only supported
URL query parameter is optional `sslmode=verify-full`. The job exits
nonzero on configuration, connection, query or result failure, and logs
only a generic failure or an anonymised-row count, never attendee data or
credentials. Database/provider diagnostics must also be access-controlled
and configured not to retain sensitive data.

Choose and deploy a trusted scheduler with retries; monitor successful
completion, failures, missed or late runs, and overdue records, and alert
an operator. A scheduler cannot guarantee the 28-day deadline during an
outage: define an incident and catch-up process. A successful zero-count
run alone does not establish that no overdue data exists. Establish
separate retention and deletion procedures for backups, logs and exports.

Remote profile editing is separately opt-in with
`VITE_SHARED_PROFILE_EDIT_PREVIEW=true`. It is experimental and must
not be enabled against production: the combined profile mutation,
permissions and transactional behaviour still require isolated Hasura
verification. A failed or malformed response may have been committed;
copy any edits and reload the saved profile before retrying.

To configure the remote auth flow, set `VITE_CLERK_PUBLISHABLE_KEY`
and `VITE_HASURA_GRAPHQL_ENDPOINT` in `frontend/.env.local`. Create
a Clerk JWT template named `hasura` with the standard Hasura
claims, including `x-hasura-user-id`, and configure Hasura
to validate Clerk's JWKS URL. Set the Neon database URL,
JWT configuration, admin secret, and `anonymous` unauthorized
role on the Hasura server only. Never put the Hasura admin
secret in a `VITE_` variable. The app deliberately shows a
configuration error if the public frontend settings are missing.
Do not apply migrations or metadata to production from this checkout:
the historical `002_account_username` migration was removed and
renamed `user_accounts.name` to `username`, whereas the current
`001` migration and adapter expect `name`. Inspect each environment's
actual schema and migration history in isolation before deciding how
to reconcile it; do not blindly recreate or apply the old migration.

### Isolated backend verification

Remaining draft SQL and JSON metadata fragments are not active migrations
or complete Hasura metadata. The active migrations and metadata have local
contract tests but are not live-verified. Use a disposable Hasura instance
and separate Neon database, with test identities and no production data or
credentials. First inspect the actual schema and migration history,
reconcile the historical username migration, and assemble and review
complete metadata.
Do not run the CLI against an environment until its endpoint and database
have been independently verified as disposable.

#### Live test environment

For an approval-gated, six-user account/profile fixture lifecycle, see the
[creation runbook](docs/test-fixtures/create.md) and separate
[owner-only cleanup runbook](docs/test-fixtures/cleanup.md). These templates do
not authorize execution and must not be used with existing test users.

`npm run test:live` (GraphQL, three Clerk Development identities) and
`npm run e2e:live` (browser registration and sign-in) run only against the
verified test services: `harmonise-test.hasura.app`, its Neon test database
and the Clerk Development instance `mighty-sparrow-6930`. They read only
`frontend/.env.test.local` (Git-ignored, never `.env.local`) and refuse to
start if the Hasura host, Clerk key or secrets do not match. Ordinary
`npm test` and `npm run e2e` never use live services.

`frontend/.env.test.local` needs: `VITE_CLERK_PUBLISHABLE_KEY`,
`VITE_HASURA_GRAPHQL_ENDPOINT`, and the secrets `HASURA_GRAPHQL_ADMIN_SECRET`
(test project), `CLERK_SECRET_KEY` (`sk_test_`) and the three test account
emails `HARMONISE_TEST_{BAND,PROMOTER,VENUE}_EMAIL`. JWTs are minted at run
time from the Clerk `hasura` template and are never stored. Apply schema
changes only after verifying the test endpoint and migration history.

The hosted test source uses the server-side `HARMONISE_TEST_DATABASE_URL`
with `harmonise_test_runtime`. Repository metadata instead references
`HASURA_GRAPHQL_DATABASE_URL`, which currently uses the test owner role.
A full repository metadata apply would restore the owner connection. Preserve
the hosted source's runtime variable when deploying metadata, then verify the
actual database role and metadata consistency. Do not copy connection strings
or secrets into metadata.

Known gap: Clerk Development asks for an email code on a first sign-in from a
new browser (`needs_client_trust`); the app does not handle it yet, so that
case is a `test.fixme` in the live browser suite.

#### Shared marketplace cancellation (test environment only)

The cancellation migration and metadata are applied to the hosted test
environment and have passed restricted-role marketplace smoke tests. Verify the
target and migration history before any future deployment; do not reapply the
migration. The migration refuses to proceed if any event is already
cancelled; reconcile such history explicitly rather than inventing timestamps
or booking statuses. Deploy the compatible shared client and metadata together:
older clients do not understand cancellation states.

The trusted Hasura database role is not an end-user identity boundary: untrusted
users must have neither direct SQL access nor its credentials. Hasura injects the
session into `cancel_event`; the function checks promoter ownership, and Hasura
does not permit direct user writes to marketplace tables. The migration revokes
PUBLIC execution of the new function and grants it to the migration role. Apply
it through the test Hasura source so that role is the trusted service role, or
grant execution separately to the trusted source role if deployment roles differ.
Existing database-role grants and memberships must be independently audited;
this migration does not narrow the existing service role's other privileges.

For the PostgreSQL concurrency tests, add the secret
`HARMONISE_TEST_DATABASE_URL` for the confirmed Neon test database to
`frontend/.env.test.local`. The test validates the exact confirmed test host,
requires TLS certificate verification and refuses other database hosts. The
three configured Clerk test identities must already have matching accounts.
The test venue must be available for the test event dates. Live tests create
test-only events and retain their history; they do not clean up by deleting
records. A failed test can leave an open fixture or accepted venue reservation.
The test database login must be a trusted role with the privileges needed to
create test fixtures and execute the existing marketplace functions and
`cancel_event`; a separate operator login may need an explicit function grant.

After securely setting `HASURA_GRAPHQL_ADMIN_SECRET` in the shell from the test
project (without placing it in command history), use:

```sh
hasura --project hasura --endpoint https://harmonise-test.hasura.app migrate status --database-name default
npm test
npm run build
npm run native:typecheck
npm exec -- vitest run --root native backend.test.ts
npm run e2e
npm run test:live
```

Do not run these commands against production. The schema migration deliberately
has no automatic destructive rollback; cancellation history must be reconciled
before any manual reversal.

#### Authentication and profile verification

The Clerk registration, email-code verification, sign-in and sign-out flows
are tested with the Clerk SDK mocked; these tests do not send email or require
Clerk credentials. The account/profile store tests verify the three-account
provisioning mutation contract, profile reads and edits. The metadata tests
check the checked-in access rules, but neither proves how a deployed Hasura
instance enforces them.

The opt-in integration test
`backend/hasura/accountProfile.integration.test.ts` creates account/profile
rows for three disposable Clerk test identities (band, promoter and venue),
edits their profiles, checks anonymous public-profile reads and attempts a
no-op cross-owner profile update. It needs a fresh disposable database: the
test creates rows and does not delete them. Create three test identities and
obtain their test-user JWTs through a secure mechanism; provide the matching
Clerk user IDs and tokens as environment variables:

- `HARMONISE_ISOLATED_BAND_USER_ID` and `HARMONISE_ISOLATED_BAND_USER_JWT`
- `HARMONISE_ISOLATED_PROMOTER_USER_ID` and
  `HARMONISE_ISOLATED_PROMOTER_USER_JWT`
- `HARMONISE_ISOLATED_VENUE_USER_ID` and
  `HARMONISE_ISOLATED_VENUE_USER_JWT`
- `HARMONISE_ISOLATED_PROFILE_CONFIRMATION=YES_DISPOSABLE_PROFILES_ONLY`
- `HARMONISE_ISOLATED_CONFIRMATION=YES_ISOLATED_ONLY` and
  `HARMONISE_ISOLATED_ENDPOINT` set to the verified loopback Hasura URL

Then run:

```sh
npx vitest run --config vitest.config.ts backend/hasura/accountProfile.integration.test.ts
```

The test refuses non-loopback endpoints, but a loopback tunnel can still target
production; independently verify its destination. This integration test has
not run against a live isolated Hasura instance in this workspace.

The opt-in read-only test in `backend/hasura/isolatedPermissions.integration.test.ts`
checks only that anonymous users cannot query reservation IDs and that a
test user can query the reservation field. It does not test row isolation,
delegation, mutations, concurrency, retention scheduling, or all private
fields. Set `HARMONISE_ISOLATED_CONFIRMATION=YES_ISOLATED_ONLY`,
`HARMONISE_ISOLATED_ENDPOINT` to the local Hasura GraphQL URL using
`127.0.0.1` or `::1`, and `HARMONISE_ISOLATED_USER_JWT` to a test-user
token through a secure environment mechanism, then run:

```sh
npx vitest run --config vitest.config.ts backend/hasura/isolatedPermissions.integration.test.ts
```

An additional read-only row-isolation probe is prepared but also skipped by
default. In a verified disposable environment, create two reservations with
synthetic attendee details for events owned by two different test users,
and a third unrelated test user. Set
`HARMONISE_ISOLATED_ROW_CONFIRMATION=YES_DISPOSABLE_FIXTURES_ONLY`, the
common confirmation and endpoint above, and provide these securely:

- `HARMONISE_ISOLATED_FIRST_RESERVATION_ID` and
  `HARMONISE_ISOLATED_SECOND_RESERVATION_ID`
- `HARMONISE_ISOLATED_FIRST_OWNER_JWT`,
  `HARMONISE_ISOLATED_SECOND_OWNER_JWT`, and
  `HARMONISE_ISOLATED_UNRELATED_USER_JWT`

Run the same command above. Each owner must see their own fixture and its
attendee fields but not the other fixture; the unrelated user must see
neither. The probe does not create, modify or delete fixtures, and a passing
result covers only these specific row reads—not delegation, mutations,
concurrency or other permissions. These checks have only been tested with
mock responses; they have not run against live Hasura.

The probe refuses non-loopback endpoints and redirects, but a loopback
tunnel could still point to production: independently verify its target.
Without explicit confirmation the live test is skipped. Do not copy
secrets into source files, command history, or logs. A trusted operator
must separately arrange and monitor the retention job, verify its
database role, and test all permissions and concurrent operations before
deployment.

In remote-auth mode, events and performance slots, applications,
invitations, confirmed bookings, venue availability and booking requests,
reviews, reputation, completed-event history and ticket reservations use
Hasura. Public profiles show shared reputation, review history and completed
events. Signed-in dashboards read the account's role-specific data from
Hasura, including ticket inventory/reservations for promoters and advertised
availability for venues. Dashboard refresh re-reads current data. Local demo
workflows remain browser-local.
Existing local event data is left untouched and is not imported;
it remains available only in the local/demo workflow.
The isolated demo-auth mode used by Playwright continues to use
browser-local data and does not require production Clerk credentials.

The GitHub Actions CI workflow builds the app and runs the coverage and
Playwright suites. It does not configure or verify a live Hasura backend;
the isolated permissions test remains skipped unless explicitly enabled.

Remote event discovery reads public events and performance slots
from Hasura by default, never falls back to browser-local events,
and displays backend errors with a retry option. Authenticated
promoters can publish and edit their own open events. Signed-in bands can
apply for open performance slots, and promoters can review, invite or decline
applications to their own events; bands can accept or decline their own
invitations, creating confirmed bookings on acceptance. Signed-in dashboards
use Hasura rather than the browser-local dashboard stores; the explicitly
selected demo mode remains unchanged. Shared review, reputation and
event-history reads and submissions do not require separate preview flags.
Shared ticket reservations are available without a separate ticket preview
flag.
The active event and application/booking schemas are in versioned migrations and metadata
under `hasura/migrations/` and `hasura/metadata/`. Apply it only to
an explicitly approved development/test Hasura instance. Unit and
database tests validate SQL transitions and metadata contracts; browser tests
mock GraphQL. None verifies a live Hasura or Neon service. Venue availability
and booking requests require the appropriate authenticated promoter or venue
account. Review submissions require an authenticated event participant; if a
write request fails, its outcome may be unknown, so check shared data before
retrying.

A combined historical draft remains under `hasura/drafts/003_events_and_bookings/`.
Its application and confirmed-booking tables/functions are active in
`1796590000000_applications_and_bookings`; venue availability and requests
are active in `1796600000000_venue_availability_and_bookings`; reviews and
completed-event history are active in `1796610000000_reviews_and_event_history`.
The draft's JSON metadata is a source fragment, not a complete replacement.
Event times are entered and displayed in
London time, independently of the device time zone. The form
rejects times skipped when clocks go forward and lets promoters
choose either occurrence when clocks go back. The draft JSON
metadata still describes the combined draft, not the active application
metadata. The active functions use Hasura session claims and active metadata
omits direct application and booking table writes. Verify permissions,
relationships and migrations against an isolated Hasura instance before
production use. The active schema derives a band's venue
from the accepted venue request, even when accepted later.
The `accepted_event_venues` view exposes only event and venue
identifiers for accepted requests on non-draft events. Private
venue requests must remain visible only to their participants.
Application transition functions have PGlite database tests, and their
GraphQL adapter has mocked contract tests. Neither Hasura's deployed
permission enforcement nor live Neon persistence has been verified.

The active review migration enforces completed-event eligibility,
confirmed-booking participation, reciprocal account relationships,
rating and feedback validation, and duplicate prevention. Promoters and
accepted venues can review each other once per completed event without a
band booking; reviews involving a band require its confirmed booking.
Reputation is calculated from the six review ratings in a read-only view;
profile update permissions do not allow users to change reputation fields.
Public profiles and shared dashboards read the remote review history and
calculated reputation. PGlite tests cover the database rules and metadata
tests cover permissions; browser tests mock GraphQL. Live PostgreSQL,
Hasura permissions and concurrent operations still require isolated
verification.

The active ticketing migration under `hasura/migrations/default/`
models ticket types, availability, ticket reservations and receipts.
Reservation functions lock the event row before checking event capacity,
ticket quantity and per-email limits, so concurrent requests cannot
oversell. Ticket types cannot be changed directly after creation, and event
capacity cannot be reduced below existing reservations. Hasura metadata
restricts attendee details to the event promoter and confirmed bands or the
accepted venue explicitly granted access. The promoter can revoke access;
delegates can manage ticket types. Public receipts expose only reservation
identifiers. PGlite tests cover these database rules and metadata tests cover
the configured permissions; they have not been verified against a live
Hasura/Neon instance. Shared ticketing is available in the shared event
workflow without a separate ticket preview flag. No payment is collected.
If a reservation's outcome is uncertain, retain its reference and retry the same request
or contact the organiser. The reference is saved before submission in the
current tab's session storage; after reopening the ticket view in that tab,
re-enter the same ticket type, quantity, name and email to retry. Closing
the tab or clearing browser storage can lose the reference, so keep a copy.
The app cannot send a reservation if it cannot save the recovery reference.
Clearing it does not cancel a reservation and a new request may duplicate it.
Reservations are limited to four tickets per email per event,
but unverified email addresses and browser-local limits cannot prevent
abuse. The migration includes a non-public maintenance function to remove
attendee names and emails 28 days after the event start while preserving
reservation totals. It is not scheduled or verified against Hasura or
Neon, so the retention deadline is not yet enforced. When using local
reservation workflows, the app removes attendee details after 28 days when it opens,
regains focus, or runs its hourly check; it warns if an order's event
cannot be found. This is best-effort only: a closed or suspended browser
cannot enforce a deadline, and other copies of browser data are unaffected.
Before production use, ticketing needs a trusted, monitored retention job,
isolated concurrency and permissions verification, privacy review, and
trusted abuse prevention.

The active `completed_event_history` view exposes completed past events
for their promoters, confirmed bands and accepted venues. Shared public
profiles read this projection rather than browser-local event history.
Its database and metadata contracts are tested, but deployment and live
permissions have not been verified.

Event models and persistence support optional venue
bookings, available performance slots, capacity and
ticket price, and explicit financial arrangements: fixed fee,
percentage, door split, guarantee plus percentage, or
no guarantee. Promoters can publish events with multiple performance
slots and separate terms. Bands
can discover available gigs by location, genre and date,
then submit one application per slot. In remote-auth mode, applications
are persisted in Hasura; local demo applications remain browser-local.
Promoters can review
applications to their own events. Anyone can browse;
publishing events and reviewing applications require a
signed-in promoter account, and applying requires a
signed-in band account.
Promoters can request a registered venue after publishing
an event. Venues can accept requests on any date or enable
an availability calendar and list the dates they will
consider. Venue owners can review, accept or reject requests;
an event is assigned to a venue only after acceptance.
Sample venue profiles are display-only.

Promoters can send one active invitation per performance
slot. Bands can accept or decline invitations; acceptance
creates a confirmed booking in Hasura for remote-auth accounts and in
local storage for demo accounts, while promoters can decline other
applications individually or in bulk.

Promoters can mark past events complete. Band reviews require a confirmed
band booking; promoter–venue reviews require an accepted venue booking
and do not require a band booking. Reviews include six category ratings
and written feedback; reputation scores are calculated
from submitted reviews and displayed on public profiles.

Guest ticket reservations and role-specific dashboards are
implemented in the local-storage version.
