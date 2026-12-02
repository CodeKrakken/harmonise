# Backline

Backline is an early-stage London live-music booking
platform. The first milestone sets up a Vite, React
Native Web and TypeScript frontend, shared profile
types, and a local-storage profile store.

## Development

- `npm run dev` starts the app.
- `npm test` runs Vitest and Testing Library.
- `npm run coverage` reports test coverage.
- `npm run e2e` runs Playwright tests.
- `npm run build` checks types and builds the app.

## Current milestone

The app shows sample band, promoter and venue profiles
and provides accessible registration and login forms.
Authentication is not connected yet. Events, bookings,
reviews, ticketing and dashboards are future milestones.

Profile storage is isolated behind a local-storage
adapter so it can later be replaced by a backend
repository for Neon Postgres and Hasura.
