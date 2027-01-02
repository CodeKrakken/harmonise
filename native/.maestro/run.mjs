import { createHash, randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import pg from "pg";
import { assertRunnable, auditFlows, blocked, rolesForFlows, stageFlows } from "./flow-safety.mjs";
import { loadMailbox, MailboxTimeoutError, pollCode, verifyMailbox } from "./mailbox.mjs";
import { requestManualCode, requestManualPassword } from "./manual-code.mjs";

const directory = dirname(fileURLToPath(import.meta.url));
const apk = resolve(directory, "../builds/harmonise-test-release.apk");
// This exact APK was inspected for the isolated Hasura endpoint and Clerk development key.
const approvedSha256 = "1bc618860609e91672bac593d38a7a7761195e255ac3b2e4ffe0d1aea924a372";
const serial = process.env.ANDROID_SERIAL ?? "emulator-5554";
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), "Android/Sdk");
const adb = join(sdk, "platform-tools/adb");
const maestro = process.env.MAESTRO_CLI || join(homedir(), ".maestro/bin/maestro");
const smokeFlows = ["auth-validation", "registration-navigation"];
const roles = {
  band: "user_3NCFaE9CfjuK2zfTFxlk1DM4yWd",
  promoter: "user_3NCHELukSMVhUMljqjxzWVcOUck",
  venue: "user_3NCHYu2ESwFuPGbXeAV9OX45xGl",
};
const authFlows = Object.keys(roles).map((role) => `auth-${role}`);
const roleFlows = [
  "profile-band", "profile-edit-band", "profile-promoter", "profile-venue",
  "promoter-events", "promoter-event-validation", "promoter-slots",
  "band-applications", "promoter-applications", "venue-availability",
  "promoter-venues", "confirmed-bookings-band", "confirmed-bookings-promoter",
  "booking-history-band", "booking-history-promoter", "booking-history-venue",
  "tickets-band", "tickets-promoter", "tickets-venue",
  "reviews-band", "reviews-promoter", "reviews-venue",
  "role-restrictions-band", "role-restrictions-promoter", "role-restrictions-venue",
  "auth-invalid-code", "auth-session-recovery",
  "promoter-event-create-cancel", "promoter-event-edit-cancel",
  "band-application-actions", "promoter-invitations",
  "venue-request-response", "venue-response-actions",
  "ticket-reservation-validation", "review-submit-validation",
];
const allFlows = [...smokeFlows, ...authFlows, ...roleFlows];
// Keep safety-blocked mutations out of the default run while retaining explicit rejection.
const flows = allFlows.filter((flow) => !Object.hasOwn(blocked, flow));
const roleFlowRoles = new Map(Object.entries({
  "auth-band": "band", "auth-promoter": "promoter", "auth-venue": "venue",
  "profile-band": "band", "profile-edit-band": "band",
  "band-applications": "band", "band-application-actions": "band",
  "confirmed-bookings-band": "band", "booking-history-band": "band",
  "tickets-band": "band", "reviews-band": "band", "role-restrictions-band": "band",
  "auth-invalid-code": "band", "auth-session-recovery": "band",
  "ticket-reservation-validation": "band", "review-submit-validation": "band",
  "profile-promoter": "promoter", "promoter-events": "promoter",
  "promoter-event-validation": "promoter", "promoter-slots": "promoter",
  "promoter-applications": "promoter", "promoter-venues": "promoter",
  "confirmed-bookings-promoter": "promoter", "booking-history-promoter": "promoter",
  "tickets-promoter": "promoter", "reviews-promoter": "promoter",
  "role-restrictions-promoter": "promoter", "promoter-event-create-cancel": "promoter",
  "promoter-event-edit-cancel": "promoter", "promoter-invitations": "promoter",
  "venue-request-response": "promoter",
  "profile-venue": "venue", "venue-availability": "venue",
  "booking-history-venue": "venue", "tickets-venue": "venue", "reviews-venue": "venue",
  "role-restrictions-venue": "venue", "venue-response-actions": "venue",
}));
const privateConfig = resolve(directory, "../.env.maestro.local");
const fixtureConfig = resolve(directory, "../../frontend/.env.test.local");

function privateEnv(path, required) {
  if (!existsSync(path)) {
    if (required) throw new Error("The isolated fixture configuration is missing.");
    return {};
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0 ||
      (typeof process.getuid === "function" && stat.uid !== process.getuid())) {
    throw new Error(`Private configuration ${path} must be an owner-only regular file.`);
  }
  return parseEnv(readFileSync(path, "utf8"));
}

async function json(url, headers) {
  const response = await fetch(url, { headers, redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`Isolated service verification failed (HTTP ${response.status}).`);
  return response.json();
}

async function credentials(selectedRoles) {
  const fixture = privateEnv(fixtureConfig, true);
  const local = privateEnv(privateConfig, false);
  const supplied = { ...local, ...process.env };
  const publicKey = fixture.VITE_CLERK_PUBLISHABLE_KEY ?? "";
  const domain = publicKey.startsWith("pk_test_")
    ? Buffer.from(publicKey.slice(8), "base64").toString("utf8") : "";
  if (fixture.VITE_HASURA_GRAPHQL_ENDPOINT !== "https://harmonise-test.hasura.app/v1/graphql" ||
      domain !== "mighty-sparrow-6930.clerk.accounts.dev$" ||
      !fixture.CLERK_SECRET_KEY?.startsWith("sk_test_") || !fixture.NEON_API_KEY) {
    throw new Error("Isolated Clerk, Hasura and Neon configuration is required.");
  }
  const headers = { authorization: `Bearer ${fixture.CLERK_SECRET_KEY}`, "Clerk-API-Version": "2024-10-01" };
  const instance = await json("https://api.clerk.com/v1/instance", headers);
  if (instance.object !== "instance" || instance.environment_type !== "development") {
    throw new Error("Clerk Development instance could not be verified.");
  }
  const identities = {};
  for (const role of selectedRoles) {
    const email = fixture[`HARMONISE_TEST_${role.toUpperCase()}_EMAIL`];
    if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) throw new Error(`Missing ${role} fixture email.`);
    const users = await json(`https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`, headers);
    if (!Array.isArray(users) || users.length !== 1 || users[0].id !== roles[role] ||
        !users[0].email_addresses?.some((address) =>
          address.id === users[0].primary_email_address_id && address.email_address?.toLowerCase() === email.toLowerCase())) {
      throw new Error(`The ${role} Clerk fixture identity could not be verified.`);
    }
    identities[role] = { email, password: supplied[`HARMONISE_TEST_${role.toUpperCase()}_PASSWORD`] };
  }
  let url;
  try { url = new URL(fixture.HARMONISE_TEST_DATABASE_URL); } catch { throw new Error("Invalid isolated runtime database URL."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname !== "/neondb" ||
      !url.username || url.hash || (url.port && url.port !== "5432") ||
      [...url.searchParams.keys()].some((key) => !["sslmode", "channel_binding"].includes(key)) ||
      url.searchParams.getAll("sslmode").length > 1 ||
      url.searchParams.getAll("sslmode").some((mode) => !["require", "verify-full"].includes(mode)) ||
      url.searchParams.getAll("channel_binding").length > 1 ||
      url.searchParams.getAll("channel_binding").some((value) => value !== "require")) {
    throw new Error("Invalid isolated runtime database URL.");
  }
  const neon = await json("https://console.neon.tech/api/v2/projects/snowy-frog-04228173/branches/br-shy-flower-bjkkupp1/endpoints",
    { authorization: `Bearer ${fixture.NEON_API_KEY}` });
  const endpoints = neon.endpoints?.filter((item) => item.project_id === "snowy-frog-04228173" &&
    item.branch_id === "br-shy-flower-bjkkupp1" && item.type === "read_write" && item.disabled === false);
  const host = endpoints?.[0]?.host;
  const pooledHost = typeof host === "string" && /^ep-[a-z0-9-]+\./.test(host)
    ? host.replace(/^(ep-[^.]+)/, "$1-pooler") : "";
  if (!Array.isArray(endpoints) || endpoints.length !== 1 || !host ||
      ![host, pooledHost].includes(url.hostname)) {
    throw new Error("The runtime database endpoint is not the verified test branch.");
  }
  url.searchParams.delete("sslmode");
  url.searchParams.delete("channel_binding");
  const client = new pg.Client({ connectionString: url.toString(), ssl: { rejectUnauthorized: true },
    enableChannelBinding: true, connectionTimeoutMillis: 10000, statement_timeout: 15000, query_timeout: 20000 });
  try {
    await client.connect();
    const identity = await client.query(`SELECT current_setting('neon.project_id', true) AS project,
      current_setting('neon.branch_id', true) AS branch, current_database() AS database,
      current_user AS role, session_user AS session_role`);
    const row = identity.rows[0];
    if (identity.rowCount !== 1 || row.project !== "snowy-frog-04228173" ||
        row.branch !== "br-shy-flower-bjkkupp1" || row.database !== "neondb" ||
        row.role !== "harmonise_test_runtime" || row.session_role !== row.role) {
      throw new Error("The runtime database identity does not match the test branch.");
    }
    const accounts = await client.query("SELECT id, name, account_type FROM public.user_accounts WHERE id = ANY($1::text[])",
      [selectedRoles.map((role) => roles[role])]);
    for (const role of selectedRoles) {
      const matches = accounts.rows.filter((account) => account.id === roles[role] && account.account_type === role);
      if (matches.length !== 1 || typeof matches[0].name !== "string" || !matches[0].name.trim()) {
        throw new Error(`The ${role} application account could not be verified.`);
      }
      const name = matches[0].name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      identities[role].expected = `^${name}'s dashboard$`;
    }
  } catch (error) {
    if (error instanceof Error && (
      error.message === "The runtime database identity does not match the test branch." ||
      /^The (band|promoter|venue) application account could not be verified\.$/.test(error.message)
    )) throw error;
    throw new Error("Isolated runtime database verification failed.");
  } finally {
    await client.end();
  }
  for (const role of selectedRoles) {
    if (!identities[role].password) identities[role].password = await requestManualPassword(role);
  }
  return identities;
}

function command(program, args) {
  const result = spawnSync(program, args, { encoding: "utf8" });
  if (result.error || result.status !== 0) {
    const detail = result.error?.message || result.stderr.trim() || `exit ${result.status}`;
    throw new Error(`Could not run ${program}: ${detail}. Check that the emulator is online and all ADB clients use the same SDK version.`);
  }
  return result.stdout.trim();
}

try {
  if (process.env.HARMONISE_MAESTRO_CONFIRMATION !== "YES_ISOLATED_ONLY") {
    throw new Error("Set HARMONISE_MAESTRO_CONFIRMATION=YES_ISOLATED_ONLY.");
  }
  const selected = process.argv.slice(2);
  if (selected.some((name) => !allFlows.includes(name))) {
    throw new Error(`Unknown flow. Choose from: ${flows.join(", ")}.`);
  }
  const chosen = selected.length ? selected : flows;
  const snapshots = auditFlows(directory);
  for (const flow of chosen) assertRunnable(flow, snapshots);
  const selectedRoles = rolesForFlows(chosen, smokeFlows, roleFlowRoles);
  if (selectedRoles.length) {
    throw new Error("Authenticated Maestro flows are blocked: sensitive input can be persisted in diagnostics.");
  }
  if (!/^emulator-\d+$/.test(serial)) throw new Error("Only an Android emulator serial is allowed.");
  if (!existsSync(apk)) throw new Error("The approved test APK is missing.");
  if (createHash("sha256").update(readFileSync(apk)).digest("hex") !== approvedSha256) {
    throw new Error("The local APK is not the approved isolated-test artifact.");
  }
  const packagePath = command(adb, ["-s", serial, "shell", "pm", "path", "--user", "0", "com.codekrakken.harmonise"]);
  const match = /^package:(\/data\/app\/[A-Za-z0-9_~./=+-]+\/base\.apk)$/.exec(packagePath);
  if (!match) throw new Error("The emulator must have the approved test APK installed as a single APK.");
  const installedHash = command(adb, ["-s", serial, "shell", "sha256sum", match[1]]).split(/\s+/)[0];
  if (installedHash !== approvedSha256) throw new Error("The installed APK is not the approved isolated-test artifact.");

  const accounts = selectedRoles.length ? await credentials(selectedRoles) : {};
  const mailSettings = selectedRoles.length ? { ...privateEnv(privateConfig, false), ...process.env } : {};
  const manualCode = mailSettings.HARMONISE_MAESTRO_MANUAL_CODE !== "NO";
  const sender = mailSettings.HARMONISE_MAESTRO_CLERK_SENDER?.toLowerCase();
  if (selectedRoles.length && !manualCode && (!sender || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender))) {
    throw new Error("Set HARMONISE_MAESTRO_CLERK_SENDER to the exact Clerk verification sender address.");
  }
  if (!manualCode) {
    for (const role of selectedRoles) {
      accounts[role].mailbox = loadMailbox(role, accounts[role].email);
      await verifyMailbox(role, accounts[role].email, accounts[role].mailbox);
    }
  }
  const maestroEnv = Object.fromEntries(
    ["HOME", "USER", "LOGNAME", "SHELL", "JAVA_HOME", "TMPDIR", "LANG", "LC_ALL"]
      .filter((key) => process.env[key] !== undefined)
      .map((key) => [key, process.env[key]]),
  );
  let failures = 0;
  const runLabel = `Maestro ${randomUUID().slice(0, 8)}`;
  for (const flow of chosen) {
    const role = roleFlowRoles.get(flow);
    const temporary = mkdtempSync(join(tmpdir(), "harmonise-maestro-private-"));
    let keepArtifacts = false;
    try {
      stageFlows(snapshots, temporary);
      function execute(name, extra = {}) {
        assertRunnable(name, snapshots);
        const result = spawnSync(maestro, [
          "test", "--udid", serial, "--no-ansi", "--debug-output", temporary,
          "--test-output-dir", temporary, join(temporary, `${name}.yaml`),
        ], {
          encoding: "utf8", maxBuffer: 8 * 1024 * 1024,
          env: {
            ...maestroEnv,
            ANDROID_HOME: sdk,
            ANDROID_SDK_ROOT: sdk,
            PATH: `${join(sdk, "platform-tools")}${delimiter}${process.env.PATH ?? ""}`,
            MAESTRO_CLI_NO_ANALYTICS: "1",
            MAESTRO_TEST_RUN_LABEL: runLabel,
            ...(role ? {
              MAESTRO_TEST_EMAIL: accounts[role].email,
              MAESTRO_TEST_PASSWORD: accounts[role].password,
              MAESTRO_EXPECTED_ACCOUNT: accounts[role].expected,
            } : {}),
            ...extra,
          },
        });
        if (result.error) throw result.error;
        return result.status === 0;
      }
      function requireFlow(name, extra) {
        if (execute(name, extra)) return;
        keepArtifacts = process.env.HARMONISE_MAESTRO_KEEP_FAILED_ARTIFACTS === "YES";
        if (keepArtifacts) console.error(`Private failure artifacts retained at ${temporary}; remove them after inspection.`);
        throw new Error(`${flow} failed during ${name}.`);
      }
      if (role) {
        requireFlow("sign-in");
        let after = Date.now();
        requireFlow("sign-in-submit");
        if (flow === "auth-invalid-code") {
          requireFlow("auth-invalid-code");
          console.log(`${flow}: passed`);
          continue;
        }
        if (execute("device-challenge")) {
          let verified = false;
          const usedCodes = new Set();
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const code = manualCode ? await requestManualCode(role) :
                await pollCode(role, accounts[role].email, accounts[role].mailbox, sender, after, 120000,
                  { excludedCodes: usedCodes });
              usedCodes.add(code);
              if (execute("device-verify", { MAESTRO_TEST_DEVICE_CODE: code })) {
                verified = true;
                console.log(`${role}: device verification via ${manualCode ? "manual entry" : "mailbox"} passed`);
                break;
              }
            } catch (error) {
              if (!(error instanceof MailboxTimeoutError) || attempt !== 0) throw error;
            }
            if (attempt === 0 && execute("device-challenge")) {
              after = Date.now();
              requireFlow("device-resend");
            } else {
              break;
            }
          }
          if (!verified) throw new Error(`${flow} failed to complete device verification.`);
        } else {
          console.log(`${role}: no device challenge; code retrieval was not exercised`);
        }
        requireFlow("auth-ready");
      }
      requireFlow(flow);
      if (role && !authFlows.includes(flow)) requireFlow("sign-out");
      console.log(`${flow}: passed`);
    } catch (error) {
      failures += 1;
      if (!keepArtifacts && process.env.HARMONISE_MAESTRO_KEEP_FAILED_ARTIFACTS === "YES") {
        keepArtifacts = true;
        console.error(`Private failure artifacts retained at ${temporary}; remove them after inspection.`);
      }
      console.error(error instanceof Error ? error.message : `${flow} failed.`);
    } finally {
      if (!keepArtifacts) rmSync(temporary, { recursive: true, force: true });
    }
  }
  if (failures) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : "Maestro preflight failed.");
  process.exitCode = 1;
}
