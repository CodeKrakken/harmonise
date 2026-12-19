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

No production credentials or Expo project association are configured in this checkout.
No EAS build or production deployment has been started.

## iOS

The production EAS profile builds for devices, not the simulator. The same
production environment variables and test-mode restrictions apply as for
Android. The bundle identifier is `com.codekrakken.harmonise`; confirm it is
available to the intended Apple Developer team.

Before a device release:

1. Associate the app with an Expo project and configure the public production
   Clerk and Hasura values in its production environment.
2. Enrol in the Apple Developer Program and configure the app identifier,
   distribution certificate and provisioning profile securely with EAS.
   Never commit signing keys or passwords.
3. Ensure `ios.buildNumber` in `native/app.json` is greater than previous
   uploads for the same app version. The local version source does not
   increment it automatically.
4. Run `cd native && npx eas-cli build --platform ios --profile production`,
   then verify the signed build on a device before any submission.

The preview EAS profile targets an iOS simulator and does not establish device
signing readiness. A local native iOS build requires macOS and Xcode; a
JavaScript export alone is not an installable build.

## Production readiness checks

Isolated live verification is complete for the account/profile and protected
marketplace suites, and for one Clerk browser registration and session-lifecycle
test, including a profile edit read back in a fresh browser session. This is
evidence for the test environment only; it does not establish native-device
workflow coverage, production configuration or deployment readiness.

On 2026-12-19, isolated account tests passed 8/8, protected marketplace
tests passed 7/7, and the live browser lifecycle passed 1/1. Marketplace
writes used test-only functions and run-scoped cleanup. The browser test
used a fresh browser context, not a second physical device. No production
services were used for these tests.

The offline coverage run passed 1,656 tests with three opt-in integration
tests skipped; it included 22 local PostgreSQL concurrency tests. Coverage
including native source was 97.41% statements, 95.39% branches, 98.10%
functions and 98.58% lines. These figures do not establish device coverage.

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
