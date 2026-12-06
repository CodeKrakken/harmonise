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
| Reviews and reputation | Local reviews use completed relationships; shared reviews and calculated reputation are gated drafts. |
| Ticketing | Local unpaid reservations support ticket types and per-email limits. Gated shared drafts add delegated access. No payment processing is integrated. |
| Dashboards | Role-specific local dashboards and gated shared dashboards are available. Shared data is not live-verified. |
| Platform | React Native Web with Vite; native iOS and Android builds are not configured. |

Browser-local data is a demo, not shared or tamper-resistant. Draft
shared features must not be presented as production-ready.
Do not use real passwords or sensitive attendee data in the local demo:
its browser storage and local account checks do not provide production
authentication or access control.

Local promoters can add ticket types with prices and quantity limits.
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
- Native iOS and Android apps are not configured. Real payment processing
  remains deliberately out of scope.

### Ticketing privacy preparation

This is a preliminary engineering assessment, not a completed privacy
review or legal advice. Do not collect real attendee details until the
outstanding controls and review have been completed.

- Reservations collect an attendee name and email alongside event, ticket,
  quantity, price, creation time and a reservation reference. No payment
  information is collected. Browser-local demo reservations remain on the
  device; shared draft reservations would be stored in PostgreSQL. Shared
  reservation recovery stores only the reference in session storage, keyed
  by event, account and a SHA-256 fingerprint of the configured backend URL.
  It does not store the attendee name, email or raw backend URL there. The
  fingerprint is not encryption: do not put secrets in frontend URLs.
  Backend URL changes keep references separate; a different server behind
  the same URL or a redirected endpoint cannot be distinguished. Older
  unscoped references are not retried automatically: contact the organiser
  before explicitly clearing one.
- The draft permits the event promoter and explicitly granted participants
  to access attendee details. The intended restrictions, revocation and
  protection against unrelated users still require isolated verification.
- The draft removes names and emails 28 days after event start but retains
  reservation records and totals. No trusted scheduler is configured, and
  browser cleanup is best-effort. Backup copies, logs and other exports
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
environment, after ticketing draft 005, review and apply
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

The draft SQL and JSON metadata fragments are not active migrations or
complete Hasura metadata. Use a disposable Hasura instance and separate
Neon database, with test identities and no production data or credentials.
First inspect the actual schema and migration history, reconcile the
historical username migration, and assemble and review complete metadata.
Do not run the CLI against an environment until its endpoint and database
have been independently verified as disposable.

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

In remote-auth mode, event and performance-slot reads, publishing,
editing and discovery use Hasura. Signed-in bands and promoters also use
Hasura for applications, invitations, decisions and confirmed band bookings.
Venue booking requests, reviews and ticket reservations remain in
their own separately gated Hasura drafts; local demo workflows remain
browser-local. Shared dashboards remain preview-gated.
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
invitations, creating confirmed bookings on acceptance. The isolated
demo mode is unchanged. Shared dashboards and venue availability
remain behind `VITE_SHARED_BOOKINGS_PREVIEW=true`; reputation and
ticket reservations require their respective additional preview flags.
The active event and application/booking schemas are in versioned migrations and metadata
under `hasura/migrations/` and `hasura/metadata/`. Apply it only to
an explicitly approved development/test Hasura instance. Unit and
database tests validate SQL transitions and metadata contracts; browser tests
mock GraphQL. None verifies a live Hasura or Neon service.

A second, independent flag, `VITE_SHARED_BOOKINGS_WRITE_PREVIEW=true`,
continues to gate venue booking requests and availability writes.
Promoters can request venues; venues can manage availability and
respond to requests. These venue writes remain draft functionality
and require isolated verification.
Reviews and ticketing require the separate flags described below. If a write
request fails, its outcome may be unknown; check the shared data
before retrying.

A combined draft remains under `hasura/drafts/003_events_and_bookings/`.
Its application and confirmed-booking tables/functions have been moved into
the active `1796590000000_applications_and_bookings` migration with separate
Hasura metadata. Venue availability and venue-request SQL from that draft
remain out of scope until the venue-booking roadmap task. The draft's JSON
metadata is a source fragment, not a complete replacement. Event times are entered and displayed in
London time, independently of the device time zone. The form
rejects times skipped when clocks go forward and lets promoters
choose either occurrence when clocks go back. The draft JSON
metadata still describes the combined draft, not the active application
metadata. The active functions use Hasura session claims and active metadata
omits direct application and booking table writes. Verify permissions,
relationships and migrations against an isolated Hasura instance before
production use. The draft derives a band's venue
from the accepted venue request, even when accepted later.
Its `accepted_event_venues` view exposes only event and venue
identifiers for accepted requests on non-draft events. Private
venue requests must remain visible only to their participants.
Application transition functions have PGlite database tests, and their
GraphQL adapter has mocked contract tests. Neither Hasura's deployed
permission enforcement nor live Neon persistence has been verified.

A separate draft review schema under `hasura/drafts/004_reviews/`
enforces completed booking participation and ratings, and derives
reputation from reviews. Reviews involving a band require a confirmed
band booking; a promoter and accepted venue can each review the other
once per completed event, even without a band booking. It has
database-level tests using PGlite and a separate
metadata source fragment, which is not wired into active Hasura
metadata and must not be deployed as-is. The draft treats submitted
reviews and their booking identifiers as public. With both shared
booking flags enabled, `VITE_SHARED_REVIEWS_PREVIEW=true` additionally
exposes an experimental review form. With shared reads enabled, that
flag also displays calculated reputation and public feedback instead
of profile-stored reputation. Its GraphQL contract is mocked, not
verified against Hasura; the flag is off by default. The existing
profile reputation database fields are not updated by this view.
Live PostgreSQL, permissions and concurrent operations still require
isolated verification.

A separate ticketing draft under `hasura/drafts/005_ticketing/`
models ticket types and unpaid guest reservations, serialising
capacity checks on the event row. PGlite tests cover basic limits and
the draft metadata restricts attendee details to the event promoter
and confirmed bands or the accepted venue explicitly granted access.
The promoter can revoke access; delegates can manage ticket types.
Public receipt data exposes reservation identifiers but no attendee
details, event association, quantity or price. Neither this draft nor its
metadata has been deployed or verified against Hasura. With both
shared booking flags enabled, `VITE_SHARED_TICKETS_PREVIEW=true`
enables mock-tested ticket types, guest reservations and promoter
reservation totals. No payment is collected. If a reservation's
outcome is uncertain, retain its reference and retry the same request
or contact the organiser. The reference is saved before submission in the
current tab's session storage; after reopening the ticket view in that tab,
re-enter the same ticket type, quantity, name and email to retry. Closing
the tab or clearing browser storage can lose the reference, so keep a copy.
The app cannot send a reservation if it cannot save the recovery reference.
Clearing it does not cancel a reservation and a new request may duplicate it.
Reservations are limited to four tickets per email per event,
but unverified email addresses and browser-local limits cannot prevent
abuse. The draft includes a non-public maintenance function to remove
attendee names and emails 28 days after the event start while preserving
reservation totals. It is not scheduled or verified against Hasura or
Neon, so the retention deadline is not yet enforced. When using local
reservation workflows, the app removes attendee details after 28 days when it opens,
regains focus, or runs its hourly check; it warns if an order's event
cannot be found. This is best-effort only: a closed or suspended browser
cannot enforce a deadline, and other copies of browser data are unaffected.
The flag is off by default.
Before deployment the draft needs a trusted, monitored retention job, isolated concurrency
and permissions tests, privacy review, and trusted abuse prevention.

The `hasura/drafts/006_event_history/` projection exposes completed
past events and their confirmed participants publicly. With shared
reads and `VITE_SHARED_HISTORY_PREVIEW=true`, profiles show this
experimental shared history instead of relying on local data. The
projection and metadata are not deployed or live-verified, and the
flag is off by default.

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
