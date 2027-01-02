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
booking, venue availability and venue request operations. Promoters can save
incomplete private gig drafts, reopen them and publish once the required fields
are complete. Draft data is visible only to its creating promoter.
Slot titles and genres are not part of the shared event model. Legacy local
event snapshots are normalized when read or saved.
Booking slot titles are removed by migration `179676`; deploy its metadata and
matching clients together, because older clients still request that column.
The removed titles cannot be recovered by rolling the migration back.
The native marketplace screens have not been verified against live services.
The gig editor uses the location Worker for venue, city and postcode suggestions.
Venue owners can supply city and postcode in their profiles; selecting one fills
and locks those gig fields. Saved gig locations are snapshots and do not update
automatically if a venue later changes its profile. Suggestions are UK-only and may be incomplete or
approximate. The database currently assigns GBP to any entered non-empty city;
it does not verify that a manually entered city is in the UK or that a postcode
matches it. The native editor checks manually entered postcodes against the
Worker before publishing and asks for confirmation if the Worker cannot suggest
the entered city. A suggestion is approximate, not proof of a match; incomplete
drafts can still be saved. Other clients and direct API calls do not perform this
check. The location migration, metadata and Worker venue route must be
deployed together before this integration works against Hasura.
On the restricted test source, gig location writes require an enrolled
controlled-test session; ordinary sessions cannot execute the location mutation.
Venue profile updates are disabled in controlled-test mode and the test runtime
does not have venue-profile write privileges, so venue locations must be
populated separately there.
Date-time displays use `HH:mm, Day dd/mm/yy` in London time. Per-location time
zones are not yet available because events do not store a time zone. Date-only
availability and time-only slot values retain their original formats.
Slot end times are calculated from the stored start time and duration, wrapping
past midnight; the event editor still accepts durations in minutes.
Bands apply to gigs without seeing slots or advertised deals. Promoters choose
an available slot and a deal for each invitation; bands see that offer before
accepting. Only one application per band and gig and one active invitation per
slot are allowed. Offers can use fixed fees, ticket percentages, a guarantee
plus percentage, a door split or no guarantee. Percentage deals record gross or net as a label; no revenue or
deduction calculation is performed. Older percentage deals are migrated as gross.
New or changed percentage deals require a gross/net selection. Existing door
splits with no recorded basis remain unspecified until their terms change.
Incomplete drafts can leave that selection empty; migrations `179672`,
`179673`, and `179675` must be applied before using this version of the editor.

The `179665`–`179668` migrations require a backup and coordinated deployment
of the matching metadata and clients. They remove slot titles and genres, and
delete legacy slot-specific applications not linked to confirmed bookings;
confirmed booking history is retained. The migrations cannot restore deleted
data. Controlled-test application records must be cleaned up before migration;
the test-only `179669` through `179671` migrations and their metadata are required
for draft, application and location operations in controlled mode.
The shared-backend web screens use gig applications and per-invitation offers;
private draft management remains available in the native app only. Older
clients using slot-based mutations must be updated before deployment.
The local preview discards unconfirmed legacy slot applications when its
application store is read; confirmed bookings and their terms are retained.
Migration `179677` separates invitations into their own table and cannot be
rolled back automatically. It refuses to run on a controlled-test database
until its provenance, cancellation and cleanup safeguards are updated for
the new table. Do not deploy the migration or matching clients independently.
Bands and promoters can view confirmed bookings from accepted invitations,
including the agreed booking snapshot and current event and counterpart profile
details. Pull down to refresh. Cancelled bookings remain in booking history and are not shown on
the confirmed bookings screen. Slot start times and event locations are current
event details, not part of the confirmed-booking snapshot.
Venues can manage available dates and respond to booking requests from Venue
bookings. The promoter venue-booking screen remains implemented but currently
has no navigation entry. Availability is advisory: the backend checks
for conflicts when requests are made or accepted. Profile details are edited
through Profiles. Event date and location are shown when the event is visible;
otherwise venues should confirm these details with the promoter before responding.
Booking history shows booking snapshots and separately labels current event and
slot details. A completed label reflects the current event status, not a stored
booking status. The booking-history screen currently has no navigation entry.
Promoters can cancel their own draft or open events in Manage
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

The dashboard header provides profile access and an account menu with sign-out.
When Profile is opened from an application form, Dashboard returns to that form.
Its reputation button opens Reviews when the account has reviews. Bands have a
filterable gigs feed with expandable cards containing gig and application
details. Promoters can open event management, Applications or Invitations in
the dashboard; venues can open Events or booking requests. Venue-to-promoter
invitations are not supported and are not shown. Promoter and venue dashboard
content starts empty until a section is selected.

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

The ticketing screen is implemented but has no current navigation entry. Event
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

The Android immersive-mode config plugin hides the status and navigation bars
at activity creation and when the app regains window focus. Both navigation
stacks also keep the bars hidden when screens change. Android still allows system
bars to appear temporarily with an edge swipe or for system UI such as the
keyboard; they are controlled by the operating system.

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

### Android Maestro tests

The suite includes signed-out smoke tests and separate band, promoter and
venue authentication flows. Each role flow signs out any existing session,
uses the real sign-in screen, checks the expected account, restarts the app,
checks the account again, and signs out. The band flow also exercises
read-only marketplace screens. The three role flows have passed on the emulator
against the isolated backend using manually supplied device codes. The flows do
not create or clean up marketplace records. **Authenticated flows are currently
blocked:** Maestro can persist evaluated passwords and verification codes in
diagnostics. Do not run these flows directly to bypass the runner.

Install Maestro CLI 2.14.0, a compatible Node.js version, and Android SDK
platform-tools. Start an emulator and install the preserved test APK above.
When authenticated execution is made safe, fixture passwords can be entered
into the runner's one-time local password prompt. Do not put them in chat or
commit them. Alternatively, create the
ignored, owner-only file `native/.env.maestro.local` with the passwords of the
existing isolated Clerk Development fixture accounts:

```dotenv
HARMONISE_TEST_BAND_PASSWORD=<band fixture password>
HARMONISE_TEST_PROMOTER_PASSWORD=<promoter fixture password>
HARMONISE_TEST_VENUE_PASSWORD=<venue fixture password>
```

Set its permissions with `chmod 600 native/.env.maestro.local`. Alternatively,
set those variables in the local environment; environment values take
precedence. Missing passwords are prompted for after isolated-service and
fixture-account verification. The runner reads fixture emails and isolated-service
verification credentials from owner-only `frontend/.env.test.local`. It
verifies the approved Clerk fixture identities and Neon test branch before
running authenticated flows. It does not create, change or reset accounts.

The blocked authentication path uses manual device-verification codes by
default. Once it is made safe, set
`HARMONISE_MAESTRO_MANUAL_CODE=YES` to make that explicit in the command.
When Clerk requests a device code, its existing prompt opens a one-time
localhost URL for entering the
code from the corresponding fixture inbox. The code is not printed or saved
by the prompt; do not share the URL or put the code in chat. The page expires
after fifteen minutes. This option still uses the real sign-in screen and all
isolated-environment checks.

#### Optional mailbox authorization

Manual verification does not require OAuth. To use mailbox polling instead,
add these settings to the owner-only file described above:

```dotenv
HARMONISE_MAIL_GOOGLE_CLIENT_ID=<Google desktop OAuth client ID>
HARMONISE_MAIL_GOOGLE_CLIENT_SECRET=<Google desktop OAuth client secret>
HARMONISE_MAIL_MICROSOFT_CLIENT_ID=<Microsoft public-client application ID>
HARMONISE_MAESTRO_CLERK_SENDER=<exact Clerk verification sender address>
```

1. In [Google Cloud Console](https://console.cloud.google.com/), select or create
   a project and enable **Gmail API** under APIs & Services. Configure its OAuth
   consent screen and data access with the
   `https://www.googleapis.com/auth/gmail.readonly` scope. If publishing status
   is Testing, add both fixture Gmail addresses as test users. Under OAuth
   clients, create a **Desktop app** client; copy its client ID and client
   secret from that client into the private file above. The Gmail scope is
   restricted and publishing may require Google verification. Google normally
   expires refresh tokens for Testing apps after seven days; reauthorize the
   affected role when needed.
2. In [Microsoft Entra app registrations](https://entra.microsoft.com/), create
   an app supporting **personal Microsoft accounts**, add the mobile/desktop
   redirect URI `http://localhost:53682/callback`, and enable public client
   flows. Under API permissions add delegated Microsoft Graph `User.Read` and
   `Mail.Read`; consent as the fixture account during authorization. Copy the
   **Application (client) ID** from the app overview into the private file.
   The authorization also requests `offline_access`; no Microsoft client secret
   is needed.
3. Set `HARMONISE_MAESTRO_CLERK_SENDER` to the exact sender address shown on
   a genuine Clerk device-verification email from this development instance.
   Install native dependencies, then run each command below. Open the displayed
   authorization URL on this machine and choose the matching fixture inbox:

   ```sh
   npm --prefix native install
   npm --prefix native run maestro:authorize-mailbox -- band
   npm --prefix native run maestro:authorize-mailbox -- promoter
   npm --prefix native run maestro:authorize-mailbox -- venue
   ```

Check each authorized inbox independently without modifying its contents:

```sh
npm --prefix native run maestro:check-mailbox -- band
npm --prefix native run maestro:check-mailbox -- promoter
npm --prefix native run maestro:check-mailbox -- venue
```

The callback listens only on localhost. Each authorization verifies the mailbox
identity against its existing fixture email and saves an owner-only, ignored
`native/.env.maestro-oauth-<role>.local` token store. Keep these stores and
the private configuration out of version control and do not share them.
Re-run the corresponding authorization command if a grant is revoked or
expires. Gmail and Graph are used read-only; emails are not deleted or marked
read. OAuth registrations, provider consent and access to the three inboxes
must be supplied externally.

#### Complete Maestro suite and execution order

Run only static preparation checks with:

```sh
npm --prefix native run test:maestro:offline
```

The offline command runs all Maestro helper tests, checks YAML syntax using
`MAESTRO_CLI` (or `~/.maestro/bin/maestro`), and validates discovery and
selectors. It stops on the first failing check. The syntax check can also be
run separately with `npm --prefix native run test:maestro:syntax`.

The default selection lists the signed-out smoke tests, three authentication
flows and then the role-specific flows in the order defined by the runner.
Authenticated selections currently fail before emulator checks, credential
access or prompts because secret-safe diagnostics are not implemented.

The complete suite is **blocked**, including its default command. The runner
refuses `band-application-actions` and `promoter-event-create-cancel` because
they can write without verified run ownership and cleanup. It also refuses
`profile-edit-band` and `promoter-event-validation`: although intended as
validation tests, they tap Save or Publish without a safe recovery mechanism
if a write occurs. The YAML files remain available for future integration;
never run them directly with Maestro.

The other marketplace flows currently inspect screens or edit unsaved drafts;
their names do not imply that applications, invitations, bookings, tickets or
reviews are created. The runner checks a reviewed fingerprint for every YAML
file and runs private copies of the reviewed flows. A changed, added or missing
flow is refused until its actions and subflows are reviewed and the safety
inventory is updated. This review must account for the pinned APK's actual
behavior, not just the flow name.

For the two signed-out smoke tests, from the repository root:

```sh
export ANDROID_HOME="$HOME/Android/Sdk"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
adb -s emulator-5554 install -r native/builds/harmonise-test-release.apk
HARMONISE_MAESTRO_CONFIRMATION=YES_ISOLATED_ONLY npm --prefix native run test:maestro -- auth-validation registration-navigation
```

The current verified test APK is
`native/builds/harmonise-test-release.apk` with SHA-256
`1bc618860609e91672bac593d38a7a7761195e255ac3b2e4ffe0d1aea924a372`.

Selecting any authenticated or otherwise blocked flow, including as part of
the default suite, fails before authentication. Smoke tests expect the app to
be signed out.
Set `ANDROID_SERIAL` for a different emulator and `MAESTRO_CLI` if Maestro is
not at `~/.maestro/bin/maestro`. The runner only accepts emulator serials,
requires explicit confirmation and checks the SHA-256 of both the local and
installed APK against the specifically reviewed test artifact. That artifact
embeds the isolated `harmonise-test.hasura.app` endpoint and the existing
Clerk Development publishable key. Changes made after the APK was built are
not covered by its verification. A new APK must be independently reviewed for
its bundled endpoint and Clerk instance before updating the runner's pinned
hash. Do not run these flows directly against an unverified build.

Maestro analytics are disabled. The currently blocked authentication path
passes passwords to Maestro in its process environment, not in command-line
arguments. The runner captures its output and
puts debug logs, hierarchies and screenshots in an owner-only temporary
directory, which it deletes after each flow. These artifacts may contain
passwords, verification codes and account information: Maestro serializes
evaluated input text even when the command has a label. Thus authenticated
flows do not yet meet a requirement that credentials never be logged. An
interrupted or forcibly killed process
may leave a `harmonise-maestro-private-*` directory in the system temporary
directory. Inspect and securely remove any such remnants. Other processes
running as the same OS user may be able to read process environments or files.
Smoke-only runs need no credentials.
For local failure diagnosis, set `HARMONISE_MAESTRO_KEEP_FAILED_ARTIFACTS=YES`;
the runner reports the private directory rather than deleting it on failure.
Inspect it locally and remove it afterward; never share the artifacts.

The currently blocked optional mailbox path polls the authorized fixture inbox
for a new message from the configured sender, addressed to that
fixture and sent and received after the sign-in attempt (allowing the mail
timestamp's one-second precision). Duplicate messages with the same code are
accepted; conflicting codes are rejected. A previously rejected code is not
reused on retry. It enters the code through the app and retries once with a
newly requested code after a timeout or failed verification. The runner reports
whether mailbox verification actually occurred or Clerk did not challenge the
device. Do not run competing sign-in attempts for a fixture account:
email does not identify which simultaneous attempt requested a code. Do not
disable Clerk security or use fabricated test codes for these accounts. This
mailbox integration has not yet been verified against the live inboxes.

If both flows time out waiting for `CREATE AN ACCOUNT`, inspect Maestro's
failure screenshots and the emulator before changing selectors. Android
system dialogs can obscure an already-loaded sign-in screen. For a
`System UI isn't responding` dialog, select **Wait**, let the emulator recover,
and rerun the suite; investigate emulator resource pressure or restart the
emulator if it recurs. The flows intentionally do not dismiss system errors
or clear app data.

The requested authenticated marketplace mutation suite is not implemented. The
installed APK does not enable controlled-test mutation routing. A build with
controlled routing enabled is rejected unless it uses the exact isolated Hasura
endpoint and approved Clerk Development instance; production builds also reject
that mode. The runner cannot yet establish and enroll the actual fresh Clerk
sessions used by the app or invoke the existing operator lifecycle for
UI-created records. The backend lifecycle optionally persists a private
baseline and verified cleanup report when `HARMONISE_RUN_CHECKPOINT_DIRECTORY`
points to an owner-only directory outside the repository. Its
`recoverMarketplaceRun` function requires explicit operator confirmation and
reuses the existing provenance-checked cleanup. This checkpoint support is not
integrated with the Android runner or validated against live services; a
partially linked checkpoint must be investigated rather than bypassed.
Run creation and recovery also require the deployed `begin_operation` function
to match the reviewed run-completion lock migration exactly; its deployment
has not been verified. This lock makes run closure wait for in-flight writes.
An event title or cancellation is not proof of ownership or deletion. Profile
writes are disabled in controlled-test mode and need a separate safe strategy.
Backend-only enrolled sessions are not a substitute for the app's sessions.
See [disposable live fixtures](../docs/test-fixtures/disposable-live.md);
do not bypass those guards or use unowned records for UI tests.
