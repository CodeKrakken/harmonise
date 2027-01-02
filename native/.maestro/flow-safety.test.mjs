import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { assertRunnable, auditFlows, blocked, rolesForFlows, stageFlows } from "./flow-safety.mjs";

const directory = dirname(fileURLToPath(import.meta.url));
const digest = (text) => createHash("sha256").update(text).digest("hex");

function fixture(files, callback) {
  const root = mkdtempSync(join(tmpdir(), "maestro-safety-test-"));
  try {
    const expected = {};
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(root, `${name}.yaml`), text);
      expected[name] = digest(text);
    }
    return callback(root, expected);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("modified, unreviewed and symlinked flows fail closed", () => {
  fixture({ safe: "safe\n" }, (root, expected) => {
    assert.equal(auditFlows(root, expected).size, 1);
    writeFileSync(join(root, "safe.yaml"), "changed\n");
    assert.throws(() => auditFlows(root, expected), /changed since safety review/);
    writeFileSync(join(root, "safe.yaml"), "safe\n");
    writeFileSync(join(root, "new.yaml"), "unreviewed\n");
    assert.throws(() => auditFlows(root, expected), /reviewed inventory/);
    rmSync(join(root, "new.yaml"));
    rmSync(join(root, "safe.yaml"));
    symlinkSync(join(directory, "auth-band.yaml"), join(root, "safe.yaml"));
    assert.throws(() => auditFlows(root, expected), /regular file/);
  });
});

test("blocked flows and blocked nested flows cannot be staged or executed", () => {
  fixture({
    safe: "- runFlow: band-application-actions.yaml\n",
    "band-application-actions": "unsafe\n",
  }, (root, expected) => {
    const snapshots = auditFlows(root, expected);
    assert.throws(() => assertRunnable("band-application-actions", snapshots), /blocked/);
    assert.throws(() => assertRunnable("safe", snapshots), /blocked/);
    const output = mkdtempSync(join(tmpdir(), "maestro-staged-test-"));
    try {
      stageFlows(snapshots, output);
      assert.equal(readFileSync(join(output, "safe.yaml"), "utf8"), "- runFlow: band-application-actions.yaml\n");
      assert.throws(() => readFileSync(join(output, "band-application-actions.yaml")), /ENOENT/);
      writeFileSync(join(root, "safe.yaml"), "changed after audit\n");
      assert.equal(readFileSync(join(output, "safe.yaml"), "utf8"), "- runFlow: band-application-actions.yaml\n");
    } finally {
      rmSync(output, { recursive: true, force: true });
    }
  });
});

test("role selection includes standalone role flows and rejects unclassified roles", () => {
  const roles = new Map([["profile-band", "band"], ["auth-promoter", "promoter"]]);
  assert.deepEqual(rolesForFlows(
    ["auth-validation", "profile-band", "auth-promoter", "profile-band"],
    ["auth-validation"], roles,
  ), ["band", "promoter"]);
  assert.throws(() => rolesForFlows(["unknown"], [], roles), /no reviewed account role/);
});

test("runner starts the safe default suite and rejects each unsafe flow before emulator or network access", () => {
  for (const args of [[], ...Object.keys(blocked).map((name) => [name])]) {
    const result = spawnSync(process.execPath, [join(directory, "run.mjs"), ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        HARMONISE_MAESTRO_CONFIRMATION: "YES_ISOLATED_ONLY",
        ANDROID_SERIAL: "invalid-serial",
      },
    });
    assert.equal(result.status, 1, result.stderr);
    if (args.length === 0) assert.match(result.stderr, /Only an Android emulator serial is allowed/);
    else assert.match(result.stderr, /is blocked:/);
    assert.doesNotMatch(result.stderr, /database|Clerk/i);
  }
});

test("authenticated flows pass safety preflight but stop before credentials on an invalid emulator", () => {
  for (const args of [
    ["auth-promoter"], ["profile-band"], ["auth-validation", "auth-venue"],
  ]) {
    const result = spawnSync(process.execPath, [join(directory, "run.mjs"), ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        HARMONISE_MAESTRO_CONFIRMATION: "YES_ISOLATED_ONLY",
        ANDROID_SERIAL: "invalid-serial",
      },
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Only an Android emulator serial is allowed/);
    assert.doesNotMatch(result.stderr, /fixture configuration|password prompt/i);
  }
});

test("signed-out smoke selection is not blocked by the authentication safety gate", () => {
  const result = spawnSync(process.execPath, [join(directory, "run.mjs"), "auth-validation"], {
    encoding: "utf8",
    env: {
      ...process.env,
      HARMONISE_MAESTRO_CONFIRMATION: "YES_ISOLATED_ONLY",
      ANDROID_SERIAL: "invalid-serial",
    },
  });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Only an Android emulator serial is allowed/);
});
