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
Production account creation and sign-in use Clerk, with
email verification for new accounts. Account usernames and
role-specific profiles are stored in Hasura over GraphQL;
public profile data is loaded from Hasura, with bundled
sample profiles shown as read-only previews when needed.
Existing localStorage accounts and profiles are not imported.

To run the production auth flow, copy
`frontend/.env.example` to `frontend/.env.local` and set
the Clerk publishable key and Hasura GraphQL endpoint. Create
a Clerk JWT template named `hasura` with the standard Hasura
claims, including `x-hasura-user-id`, and configure Hasura
to validate Clerk's JWKS URL. Set the Neon database URL,
JWT configuration, admin secret, and `anonymous` unauthorized
role on the Hasura server only. Never put the Hasura admin
secret in a `VITE_` variable. The Hasura CLI config defaults
to `http://localhost:8080`; when applying changes to production,
pass the deployed Hasura endpoint explicitly. From the `hasura/`
directory, check migration status and apply any missing migration:

```sh
hasura migrate status --database-name default \
  --endpoint "$HASURA_ENDPOINT"
hasura migrate apply --database-name default \
  --endpoint "$HASURA_ENDPOINT"
hasura metadata apply --endpoint "$HASURA_ENDPOINT"
hasura metadata reload --endpoint "$HASURA_ENDPOINT"
```

In particular, confirm migration `002_account_username` is applied.
The metadata commands publish permissions and refresh Hasura's
schema cache. The CLI reads `HASURA_GRAPHQL_ADMIN_SECRET` from
the environment; keep it in your shell's secret manager or other
secure environment configuration. The app deliberately shows a
configuration error if the public frontend settings are missing.

By default, event publishing, applications, venue bookings,
reviews, ticket reservations and dashboard activity remain in
browser localStorage for the next migration stages. The
Playwright suite opts into its isolated local demo-auth mode;
it does not require production Clerk credentials.

An experimental, read-only shared-gig preview can be enabled in
remote mode by setting `VITE_SHARED_BOOKINGS_PREVIEW=true` in
`frontend/.env.local` and restarting Vite. It reads events from
Hasura, never falls back to local events, and displays errors with
a retry option. The dashboard and booking, review and ticket
operations are unavailable in this mode. Demo mode is unchanged.
The preview requires a separately configured Hasura instance with
the draft schema and appropriate permissions; do not deploy the
draft as-is. The preview's unit and browser tests mock GraphQL,
and do not verify a live Hasura or Neon service.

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

Event models and persistence support optional venue
bookings, available performance slots, capacity and
ticket price, and explicit financial arrangements: fixed fee,
percentage, door split, guarantee plus percentage, or
no guarantee. Promoters can publish events, and bands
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

Promoters can mark past events complete. After a confirmed
band booking and, where applicable, an accepted venue
booking, participating bands, promoters and venues can
review one another. Reviews include six category ratings
and written feedback; reputation scores are calculated
from submitted reviews and displayed on public profiles.

Guest ticket reservations and role-specific dashboards are
implemented in the local-storage version.
