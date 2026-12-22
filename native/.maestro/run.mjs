import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const directory = dirname(fileURLToPath(import.meta.url));
const apk = resolve(directory, "../builds/harmonise-test-release.apk");
// This exact APK was inspected for the isolated Hasura endpoint and Clerk development key.
const approvedSha256 = "1819ef5a58710a8ed067fe22e05169c5717f7416c025a69e112e30891cfa62c3";
const serial = process.env.ANDROID_SERIAL ?? "emulator-5554";
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || join(homedir(), "Android/Sdk");
const adb = join(sdk, "platform-tools/adb");
const maestro = process.env.MAESTRO_CLI || join(homedir(), ".maestro/bin/maestro");
const smokeFlows = ["auth-validation", "registration-navigation"];
const flows = [...smokeFlows, "band-readonly"];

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
  if (selected.some((name) => !flows.includes(name))) {
    throw new Error(`Unknown flow. Choose from: ${flows.join(", ")}.`);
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

  const maestroEnv = { ...process.env };
  for (const key of Object.keys(maestroEnv)) {
    if (key.startsWith("MAESTRO_")) delete maestroEnv[key];
  }
  const result = spawnSync(maestro, [
    "test", "--udid", serial, "--no-ansi",
    ...(selected.length ? selected : smokeFlows).map((name) => join(directory, `${name}.yaml`)),
  ], {
    stdio: "inherit",
    env: {
      ...maestroEnv,
      ANDROID_HOME: sdk,
      ANDROID_SDK_ROOT: sdk,
      PATH: `${join(sdk, "platform-tools")}${delimiter}${process.env.PATH ?? ""}`,
      MAESTRO_CLI_NO_ANALYTICS: "1",
    },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : "Maestro preflight failed.");
  process.exitCode = 1;
}
