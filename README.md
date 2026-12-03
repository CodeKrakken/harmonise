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
Local account creation and login are implemented. Signing
up creates a basic role-specific profile in local storage,
which appears on the landing page and can be opened.
Bundled sample profiles are a read-only fallback when
profile storage is empty.

The app currently stores accounts, profiles, events and
bookings in browser localStorage. A Neon Postgres / Hasura
migration is being introduced in stages. The first schema
migration covers Clerk-backed accounts and role-specific
profiles; app data remains local until each workflow is
cut over and verified.

The Hasura transport in `backend/hasura/hasuraClient.ts`
uses Clerk session JWTs for authenticated requests; public
requests must explicitly opt in to anonymous access. The
browser never uses a Hasura admin secret. Schema migrations
and ownership permissions are in `hasura/migrations/` and
`hasura/metadata/`; they have not yet been applied to a live
Neon database. Configure the Hasura server with the database
URL, Clerk JWKS URL, admin secret, and `anonymous` as its
unauthorized role. Set up Clerk's `hasura` JWT template with
the standard Hasura claims. Existing localStorage accounts
and data are not imported; users will start fresh when the
remote workflows are enabled.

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
