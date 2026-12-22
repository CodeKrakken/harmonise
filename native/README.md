# Native data layer

Clerk persists sessions through its existing SecureStore token cache.
`createNativeBackend` in `backend.ts` uses the signed-in user ID and a fresh
Clerk `hasura` token for each request. It reuses the shared Hasura client and
account/profile and event/booking stores. Account loading still goes through `loadAccount`; profile
writes are limited to the signed-in user's ID. Callers must surface rejected
requests and session errors. Use the existing test Hasura endpoint for development.

The separately deployed controlled-test configuration requires
`EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE=true`. In this mode the app requests
Clerk session tokens and calls the protected `test_*` marketplace functions.
Only the designated test endpoint and three established accounts are accepted;
account provisioning and profile changes are disabled. The mode cannot work
until the test-only JWT configuration and functions are deployed and the
current session is verified and enrolled by the operator. Leave it disabled
for the existing Hasura JWT-template configuration.
Ticket creation, reservations and review submissions use the protected
test-only provenance wrappers in this mode. Changing ticketing grants is
disabled because no run-scoped grant cleanup is available.

`backend.marketplace` uses Hasura for event, slot, application, invitation,
booking, venue availability and venue request operations. Cancellation requires
the corresponding test-only migration and metadata. The Events screen shows
open events with available slots and their promoters, refreshing on focus or
on request. Promoters can create events and manage their own open events and
slots through the authenticated marketplace adapter. The native marketplace
screens have not been verified against live services.
Bands can apply to available slots and review applications and invitations;
promoters can review applications to their events and invite applicants.
An invitation can only be sent for an existing pending application, and the
backend permits only one application per band and slot, even if it is declined.
Only one invitation can be active per slot.
Bands and promoters can view their confirmed bookings, including the agreed
booking snapshot and current event and counterpart profile details. Pull down
to refresh. Cancelled bookings remain in booking history and are not shown on
the confirmed bookings screen. Slot start times and event locations are current
event details, not part of the confirmed-booking snapshot.
Venues can manage available dates and respond to booking requests from Venue
bookings. Promoters can browse venue profiles for their open events, request a
venue, and see request statuses. Availability is advisory: the backend checks
for conflicts when requests are made or accepted. Profile details are edited
through Profiles. Event date and location are shown when the event is visible;
otherwise venues should confirm these details with the promoter before responding.
Booking history shows booking snapshots and separately labels current event and
slot details. A completed label reflects the current event status, not a stored
booking status. Promoters can cancel their own draft or open events in Manage
events after confirmation; this also cancels related confirmed bookings and
active applications and venue requests. The backend does not support individual
band or venue cancellations, cancellation reasons, or separate cancellation
timestamps for bookings and requests. Event cancellation time is shown when visible.
The editor checks for intervening changes before saving, but the existing
backend edit operation has no atomic version check. Avoid simultaneous edits
to the same event.
Use `getBookingHistory()` to include cancelled bookings; `getConfirmedBookings()`
returns only bookings still confirmed.

The Dashboard's Profiles destination loads and edits the signed-in user's
remote profile. Profile images are supplied as URLs; image uploads are not
implemented. Website, social and media links are available for bands only,
as those fields do not exist on promoter or venue profiles.

`useLocalStores` in `storageContext.ts` provides the existing account-scoped
local stores to signed-in screens. Legacy event, application and venue-booking
snapshots remain untouched, but must not be used as authoritative marketplace data.
Its callback must be synchronous, and the returned promise must be awaited:

```ts
const withLocalStores = useLocalStores();
const reviews = await withLocalStores(({ reviews }) => reviews.getAll());
```

Each Clerk user has a separate AsyncStorage snapshot. Each operation reads that
snapshot, runs the existing synchronous store logic, and saves changes before
resolving. Sign-out revokes the previous session's access. Operations are
serialized within the app process. Do not retain stores outside the callback.
Storage or validation errors reject the operation.

The previous unscoped `harmonise-native-local-data` snapshot remains untouched:
its owner cannot be identified safely, so it is not automatically migrated.
Local data is unencrypted and is not synchronized between devices; account
namespacing is not encryption or protection against device-level access. Never
store credentials, tokens or other secrets in it. Account and profile data
remain remote, and Clerk's SecureStore session cache is unchanged.

The native entry point initializes `crypto.randomUUID` with Expo Crypto when
the runtime does not already provide it. Existing shared store logic continues
to use the same UUID API without changes.

Ticketing is available from the dashboard or an event's ticket link. Event
promoters and participants with an active ticketing grant can manage ticket
types, reservation summaries, and attendee details; Hasura remains the
authority for these permissions. Attendees can view remaining quantities and
make reservations, but the current backend has no attendee-owned reservation
history query and does not support editing or deleting ticket types. The
native workflow does not collect payment details or process payments.
The app saves only the request reference, scoped to the backend, account and
event, before submitting a reservation. It blocks a new request while the
outcome is uncertain. In the same screen, retry uses the original request;
after a restart, contact the organiser with the saved reference before
clearing it. Confirmed references remain saved until the attendee acknowledges
them. Clearing a reference does not cancel the reservation. Storage failures
are reported and prevent an untracked request.

Reviews is available from the dashboard. It shows backend-derived reputation,
received and submitted history, and review forms only for completed events
that match existing confirmed-booking or promoter/venue eligibility. Review
submissions use the existing authenticated Hasura functions and their
eligibility, duplicate, and rating rules.

## Running, testing, and building

From the repository root, install both dependency trees and configure
`native/.env.local` from `.env.example` with the Clerk publishable key and
the test Hasura GraphQL endpoint:

```sh
npm ci
npm ci --prefix native
npm run native
```

`npm run native:test` runs all native unit tests; `npm test` runs the complete
repository suite. `npm run native:typecheck` checks the native TypeScript,
`npm run build` builds the Vite application, and `npm run native:check`
validates Expo dependencies and project configuration. Metro exports can be
checked with `npm run native:export:android` and
`npm run native:export:ios`; these produce JavaScript bundles, not installable
native builds.

EAS build profiles are in `eas.json`. Sign in and associate the app with an
Expo project before building:

```sh
cd native
npx eas-cli login
npx eas-cli init
npx eas-cli build --platform android --profile preview
npx eas-cli build --platform ios --profile preview
```

The preview Android profile creates an APK; the preview iOS profile creates a
simulator build. A device iOS release requires an Apple Developer membership,
an app identifier, distribution certificate and provisioning profile configured
securely with EAS. The production profile uses the production EAS environment:

```sh
npx eas-cli build --platform ios --profile production
```

The checked-in iOS `buildNumber` and Android `versionCode` use local version
management; increment each beyond the last corresponding store upload before a
new release. See [deployment preparation](../docs/deployment.md).

For a standalone local Android release APK with JDK 17 and Android SDK 37:

```sh
npm run native:android:release
```

The generated native project is written to `native/android/` and the release
APK is written to
`native/android/app/build/outputs/apk/release/app-release.apk`. Prebuild
generates native configuration from `app.json`, plugins and `eas.json`.

Set `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` and
`EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT` in the EAS build environment. These
public values are bundled into the application; never provide Clerk secret
keys, Hasura admin secrets, database URLs, or other privileged credentials.
Only Hasura's test endpoint may be used for development and test builds.
The standalone test APK is preserved at
`native/builds/harmonise-test-release.apk`. On a booted emulator or device,
install and launch it with:

```sh
adb install -r native/builds/harmonise-test-release.apk
adb shell am start -n com.codekrakken.harmonise/com.codekrakken.harmonise.MainActivity
```

### Android Maestro smoke tests

The default Maestro suite covers signed-out launch/relaunch, sign-in validation,
registration navigation and account-type selection. Run it with the app signed
out on a disposable emulator. It preserves app data, but launches and stops
the app. Existing sessions are not cleared.

Install Maestro CLI 2.14.0, a compatible Node.js version, and Android SDK
platform-tools. Start an emulator and install the preserved test APK above.
From the repository root:

```sh
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
adb -s emulator-5554 install -r native/builds/harmonise-test-release.apk
HARMONISE_MAESTRO_CONFIRMATION=YES_ISOLATED_ONLY npm --prefix native run test:maestro
```

To run one flow, append `-- auth-validation` or `-- registration-navigation`.
There is also an experimental read-only band flow, run separately with
`-- band-readonly`. It requires an existing band session on the emulator;
it checks session persistence, event browsing, profile viewing and cancelled
editing, and review-history navigation without creating data. It has not yet
been verified with a signed-in account. Do not enter credentials into Maestro
flows: its local command logs may record input values.
Set `ANDROID_SERIAL` for a different emulator and `MAESTRO_CLI` if Maestro is
not at `~/.maestro/bin/maestro`. The runner only accepts emulator serials,
requires explicit confirmation and checks the SHA-256 of both the local and
installed APK against the specifically reviewed test artifact. That artifact
embeds the isolated `harmonise-test.hasura.app` endpoint and the existing
Clerk Development publishable key. It is an older build, so passing these
flows does not verify changes made since that APK was built. A new APK must
be independently reviewed for its bundled endpoint and Clerk instance before
updating the runner's pinned hash. Do not run these flows directly against an
unverified build.

Maestro analytics are disabled by the runner. Its local debug logs, screen
hierarchies and screenshots may contain account information; protect or
remove them appropriately. No credentials are needed for these smoke flows.

If both flows time out waiting for `CREATE AN ACCOUNT`, inspect Maestro's
failure screenshots and the emulator before changing selectors. Android
system dialogs can obscure an already-loaded sign-in screen. For a
`System UI isn't responding` dialog, select **Wait**, let the emulator recover,
and rerun the suite; investigate emulator resource pressure or restart the
emulator if it recurs. The flows intentionally do not dismiss system errors
or clear app data.

The requested authenticated marketplace suite is not implemented. It needs
secure test-account login, fresh independently verified and operator-enrolled
Clerk sessions, and run-scoped fixture setup and cleanup before mutations can
be tested safely. The controlled-test mode currently disables profile writes.
The runner does not yet create a controlled-test APK or enroll the actual
sessions established by the app; existing backend-only sessions are not a
substitute. The default pinned APK does not enable controlled-test mode.
See [disposable live fixtures](../docs/test-fixtures/disposable-live.md);
do not bypass those guards or use unowned records for UI tests.
