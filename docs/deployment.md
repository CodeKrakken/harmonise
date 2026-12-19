# Deployment preparation

## Native Android

The native Expo application is the primary product. The repository retains
`native/app.json`, `native/eas.json`, and a standalone test APK at
`native/builds/harmonise-test-release.apk`.

Before a production Android build:

1. Create or authenticate an Expo account.
2. Associate the app with an Expo project with `cd native && npx eas-cli init`.
3. Set only public production values for `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY`
   and `EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT` in the EAS build environment.
4. Use a production Clerk publishable key and production Hasura endpoint.
   Never put Clerk secret keys, Hasura admin secrets or database URLs in
   `EXPO_PUBLIC_*` variables.
5. Configure Android upload signing through EAS: create a new upload key or
   provide the existing upload keystore, its alias, keystore password and key
   password securely. For an existing Play application, use the registered
   upload key; do not use a debug keystore. Keep signing credentials out of
   the repository and public environment variables.
6. Confirm `com.codekrakken.harmonise` is the intended package and that
   `android.versionCode` in `native/app.json` is greater than every version
   already uploaded to Google Play. The local version source does not increment
   it automatically.
7. Build with `cd native && npx eas-cli build --platform android --profile production`.

The production EAS profile selects the `production` environment. On the EAS
build worker, Expo configuration rejects a non-live Clerk key, the known
isolated test endpoint, an unsafe GraphQL URL, or enabled test-session mode.
It also rejects malformed live keys and keys encoding a Clerk Development
domain. Metro substitutes a production-only module that rejects controlled
test sessions and does not bundle the approved test endpoint or account IDs.
This does not prove that the configured endpoint and Clerk instance belong
together or that the backend is production-ready; verify those separately.
The guard does not apply to preview builds or standalone local Gradle builds.

No production credentials or hosting account are configured in this checkout.
No EAS build or production deployment has been started.

## Web

The Vite application remains a separate deployment target. It can be built
with `npm ci && npm run build`. Set the public `VITE_CLERK_PUBLISHABLE_KEY`
and `VITE_HASURA_GRAPHQL_ENDPOINT` variables in the selected static host.

No hosting provider, domain, deployment secret or production URL is configured.
Do not use test-only endpoints or Clerk keys in production.

## iOS

iOS source and Expo exports are prepared. A signed simulator or device build
requires macOS, an Expo account, and Apple signing credentials. A paid Apple
Developer membership is the external requirement for device signing.

## Production readiness checks

Isolated live verification is complete for the account/profile and protected
marketplace suites, and for one Clerk browser registration and session-lifecycle
test. This is evidence for the test environment only; it does not establish
production configuration or deployment readiness.

Before deployment, verify:

- The production Clerk instance and JWT template issue the expected `sub` and
  Hasura claims.
- The production Hasura endpoint uses the correct production source and
  PostgreSQL role.
- The production Neon migration history and schema match the reviewed migrations.
- Production metadata and row permissions are applied and tested.
- Ticket-retention scheduling, monitoring and abuse controls are operational.
- The operator has selected an appropriate treatment for abandoned and
  cancelled reservations. Current reservations do not expire or cancel
  individually; cancellation closes sales but preserves reservation records.
  The retention worker removes names and emails 28 days after the event start,
  even when an event was cancelled earlier.
- Production environment variables contain no secrets in public `VITE_*` or
  `EXPO_PUBLIC_*` variables.
