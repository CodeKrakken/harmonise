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
Local account creation and login are implemented.

Profile, account and event storage are isolated behind
local-storage adapters for a future Neon Postgres and
Hasura backend.

Event models and persistence support optional venues,
available performance slots, capacity and ticket price,
and explicit financial arrangements: fixed fee,
percentage, door split, guarantee plus percentage, or
no guarantee. Promoters can publish events, and bands
can discover available gigs by location, genre and date,
then submit one application per slot. Applications are
stored locally and remain pending. Promoters can review
applications to their own events. Anyone can browse;
publishing and reviewing require a signed-in promoter
account, and applying requires a signed-in band account.
Venue choices still use sample venue profiles.

Promoter booking requests, reviews, ticket sales and
dashboards are also future milestones.
