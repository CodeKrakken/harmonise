import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertRunnable, auditFlows, blocked } from "./flow-safety.mjs";

const directory = dirname(fileURLToPath(import.meta.url));
const failures = [];
const files = readdirSync(directory).filter((name) => name.endsWith(".yaml")).sort();
const runner = readFileSync(join(directory, "run.mjs"), "utf8");
const sourceFiles = ["App.tsx", "DashboardScreen.tsx", "ProfileScreen.tsx", "ManageEventsScreen.tsx",
  "EventsScreen.tsx", "BandGigsScreen.tsx", "PromoterGigsScreen.tsx", "ApplicationsScreen.tsx", "ApplyScreen.tsx", "BookingsScreen.tsx",
  "BookingHistoryScreen.tsx", "VenueBookingsScreen.tsx", "TicketingScreen.tsx", "ReviewsScreen.tsx"];
const source = sourceFiles.map((name) => readFileSync(resolve(directory, "..", name), "utf8")).join("\n");
const sourceLower = source.toLowerCase();

try {
  const snapshots = auditFlows(directory);
  for (const name of snapshots.keys()) {
    if (!Object.hasOwn(blocked, name)) assertRunnable(name, snapshots);
  }
} catch (error) {
  failures.push(error instanceof Error ? error.message : "Maestro safety review failed.");
}

for (const name of files) {
  const path = join(directory, name);
  const text = readFileSync(path, "utf8");
  if (!/^appId:\s*com\.codekrakken\.harmonise\s*$/m.test(text)) failures.push(`${name}: missing isolated appId`);
  if (/production|prod\.clerk|admin-secret|hasura_admin_secret/i.test(text)) {
    failures.push(`${name}: contains production or privileged configuration`);
  }
  if (/mock(API|_response)|bypass.{0,20}(auth|session|security)|inject.{0,20}(session|token)/i.test(text)) {
    failures.push(`${name}: appears to mock or bypass authentication`);
  }
  for (const match of text.matchAll(/- runFlow:\s*([A-Za-z0-9._-]+\.yaml)/g)) {
    if (!existsSync(join(directory, match[1]))) failures.push(`${name}: missing subflow ${match[1]}`);
  }
  const textWithoutInputs = text.replace(/- inputText:[\s\S]*?(?=\n-[^ ]|\n-? tapOn:|$)/g, "");
  const titleMatches = [...textWithoutInputs.matchAll(/(?:tapOn:\s*)?(?:text:\s*)?["']([^"']+)["']/g)]
    .map((match) => match[1]);
  for (const title of titleMatches) {
    if (/^[^A-Za-z]*$/.test(title) || title.includes("|") || title.includes(".*") ||
        title.includes("^") || title.includes("$") || title.includes("+") ||
        title.includes("Slot ") || title.includes("YYYY-MM-DD")) continue;
    const normalized = title.replace(/\\/g, "");
    if (!/CREATE AN ACCOUNT|SIGNED OUT|START OVER|SIGN IN|SIGN OUT|BAND|PROMOTER|VENUE|Email|Password|Verification code|VERIFY|RESEND/i.test(normalized) &&
        !source.includes(normalized) && !sourceLower.includes(normalized.toLowerCase())) {
      failures.push(`${name}: selector not found in native source: ${normalized}`);
    }
  }
}

for (const name of [
  "auth-validation", "registration-navigation", "auth-band", "auth-promoter", "auth-venue",
  "profile-band", "profile-edit-band", "profile-promoter", "profile-venue",
  "promoter-events", "promoter-event-validation", "promoter-slots",
  "band-applications", "promoter-applications", "venue-availability", "promoter-venues",
  "confirmed-bookings-band", "confirmed-bookings-promoter",
  "booking-history-band", "booking-history-promoter", "booking-history-venue",
  "tickets-band", "tickets-promoter", "tickets-venue",
  "reviews-band", "reviews-promoter", "reviews-venue",
  "role-restrictions-band", "role-restrictions-promoter", "role-restrictions-venue",
  "auth-invalid-code", "auth-session-recovery",
  "promoter-event-create-cancel", "promoter-event-edit-cancel",
  "band-application-actions", "promoter-invitations",
  "venue-request-response", "venue-response-actions",
  "ticket-reservation-validation", "review-submit-validation",
]) {
  if (!existsSync(join(directory, `${name}.yaml`))) failures.push(`runner flow missing: ${name}`);
  if (!["auth-band", "auth-promoter", "auth-venue"].includes(name) && !runner.includes(name)) {
    failures.push(`runner discovery missing: ${name}`);
  }
}

if (!/^name:\s*.+/m.test(readFileSync(join(directory, "auth-band.yaml"), "utf8"))) {
  failures.push("auth-band: missing descriptive name");
}
if (!runner.includes("emulator-") || !runner.includes("approvedSha256")) {
  failures.push("runner: emulator or pinned-APK safeguard missing");
}

if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`${files.length} Maestro YAML flows passed static discovery and source-selector review.`);
}
