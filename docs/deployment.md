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
5. Build with `cd native && npx eas-cli build --platform android --profile production`.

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
- Production environment variables contain no secrets in public `VITE_*` or
  `EXPO_PUBLIC_*` variables.
