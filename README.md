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
| Events and bookings | Local workflows are available. Shared reads and writes are separately gated drafts; neither their database contracts nor permissions are live-verified. |
| Reviews and reputation | Local reviews use completed relationships; shared reviews and calculated reputation are gated drafts. |
| Ticketing | Local unpaid reservations use one event price. Gated shared drafts add ticket types, delegated access and per-email limits. No payment processing is integrated. |
| Dashboards | Role-specific local dashboards and gated shared dashboards are available. Shared data is not live-verified. |
| Platform | React Native Web with Vite; native iOS and Android builds are not configured. |

Browser-local data is a demo, not shared or tamper-resistant. Draft
shared features must not be presented as production-ready.
Do not use real passwords or sensitive attendee data in the local demo:
its browser storage and local account checks do not provide production
authentication or access control.

### Remaining launch work

- Assemble and verify the backend in an isolated environment, including
  migration reconciliation, permissions, session claims, concurrency,
  failure recovery and end-to-end workflows. The shared drafts remain off
  by default and must not be deployed as-is.
- Provide trusted abuse prevention and a monitored retention job, and
  complete a privacy review before collecting real attendee details.
- Band media supports opt-in YouTube, SoundCloud, Spotify and Vimeo
  players for recognised public link formats. Other links remain
  external links; provider privacy and embedding restrictions still apply.
- Local ticketing uses a single event price, not multiple ticket types;
  multiple types are available only in the experimental shared draft.
- Native iOS and Android apps are not configured. Real payment processing
  remains deliberately out of scope.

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

The probe refuses non-loopback endpoints and redirects, but a loopback
tunnel could still point to production: independently verify its target.
Without explicit confirmation the live test is skipped. Do not copy
secrets into source files, command history, or logs. A trusted operator
must separately arrange and monitor the retention job, verify its
database role, and test all permissions and concurrent operations before
deployment.

By default, event publishing, applications, venue bookings,
reviews, ticket reservations and dashboard activity remain in
browser localStorage for the next migration stages. The
Playwright suite opts into its isolated local demo-auth mode;
it does not require production Clerk credentials.

An experimental, read-only shared-gig preview can be enabled in
remote mode by setting `VITE_SHARED_BOOKINGS_PREVIEW=true` in
`frontend/.env.local` and restarting Vite. It reads events from
Hasura, never falls back to local events, and displays errors with
a retry option. Signed-in users can also view an experimental
shared dashboard; reputation and ticket reservations require their
respective additional preview flags. Demo mode is unchanged.
Venue profiles also display their advertised dates or their openness
to requests; requests still require venue confirmation.
The preview requires a separately configured Hasura instance with
the draft schema and appropriate permissions; do not deploy the
draft as-is. The preview's unit and browser tests mock GraphQL,
and do not verify a live Hasura or Neon service.

A second, independent flag, `VITE_SHARED_BOOKINGS_WRITE_PREVIEW=true`,
enables experimental event publishing for authenticated promoters
and slot applications and invitations for bands when the shared-gig
preview is enabled. Promoters can review or decline applications,
invite bands and complete past events; bands can accept or decline
invitations and view confirmed terms. Promoters can request venues;
venues can manage availability and respond to requests. Both flags
are off by default. Writes have only been tested with mocked GraphQL
and must not be enabled against production: the draft permissions,
functions and GraphQL contract still need isolated verification.
Reviews and ticketing require the separate flags described below. If a write
request fails, its outcome may be unknown; check the shared data
before retrying.

A draft event and booking schema is under `hasura/drafts/`.
It includes event publishing, completion and booking operations,
but is not deployable: Hasura verification and full app integration
are still required. Event times are entered and displayed in
London time, independently of the device time zone. The form
rejects times skipped when clocks go forward and lets promoters
choose either occurrence when clocks go back. The draft JSON
metadata is a source fragment, not included in the active
metadata or a complete
replacement. It specifies session-injected mutations, no direct
table writes, public event reads and participant-only private
reads. Verify these permissions and relationships against an
isolated Hasura instance before integrating or exposing them.
The draft derives a band's venue
from the accepted venue request, even when accepted later.
Its `accepted_event_venues` view exposes only event and venue
identifiers for accepted requests on non-draft events. Private
venue requests must remain visible only to their participants.
The draft read and mutation adapters are tested with mocked
responses only; neither the GraphQL contract nor permission
enforcement has been verified against a live Hasura service.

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
or contact the organiser; leaving the page loses the in-memory retry
details. Reservations are limited to four tickets per email per event,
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
then submit one application per slot. Applications are
stored locally and remain pending. Promoters can review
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
creates a confirmed booking, while promoters can decline
other applications individually or in bulk.

Promoters can mark past events complete. Band reviews require a confirmed
band booking; promoter–venue reviews require an accepted venue booking
and do not require a band booking. Reviews include six category ratings
and written feedback; reputation scores are calculated
from submitted reviews and displayed on public profiles.

Guest ticket reservations and role-specific dashboards are
implemented in the local-storage version.
