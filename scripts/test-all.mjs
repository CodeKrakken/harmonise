
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);

const npm = process.platform === "win32" ? "npm.cmd" : "npm";

const stages = [
  ["Production build", ["run", "build"]],
  ["Main test suite with coverage", ["run", "test:coverage"]],
  ["Location service tests", ["--prefix", "location-service", "test"]],
  ["Native TypeScript check", ["run", "native:typecheck"]],
  ["Native Expo health checks", ["run", "native:check"]],
  ["Offline Maestro tests and validation", [
    "--prefix", "native", "run", "test:maestro:offline"
  ]],
  ["Live backend integration tests", ["run", "test:live"]],
  ["Android Maestro end-to-end tests", [
    "--prefix", "native", "run", "test:maestro"
  ]]
];

const results = [];

console.log("\nHARMONISE COMPLETE TEST SUITE");
console.log(`Running ${stages.length} stages.\n`);

for (const [name, args] of stages) {
  console.log("\n" + "=".repeat(72));
  console.log(`STARTING: ${name}`);
  console.log("=".repeat(72));

  const start = performance.now();

  let exitCode = 1;
  let errorMessage = null;

  try {
    const result = spawnSync(npm, args, {
      cwd: root,
      stdio: "inherit",
      env: process.env,
      shell: process.platform === "win32"
    });

    if (result.error) {
      errorMessage = result.error.message;
    } else {
      exitCode = result.status ?? 1;
      if (result.signal) {
        errorMessage = `Terminated by signal ${result.signal}`;
      }
    }
  } catch (error) {
    errorMessage = error.message;
  }

  const duration = ((performance.now() - start) / 1000).toFixed(1);

  results.push({
    name,
    passed: exitCode === 0,
    exitCode,
    duration,
    errorMessage
  });

  console.log(
    `\n${exitCode === 0 ? "PASSED" : "FAILED"}: ${name} (${duration}s)`
  );

  if (errorMessage) {
    console.error(`Error: ${errorMessage}`);
  }
}

console.log("\n\n" + "=".repeat(72));
console.log("FINAL TEST SUITE SUMMARY");
console.log("=".repeat(72));

for (const result of results) {
  const status = result.passed ? "PASS" : "FAIL";
  console.log(
    `${status.padEnd(5)} | ${result.duration.padStart(7)}s | ${result.name}`
  );

  if (result.errorMessage) {
    console.log(`        ${result.errorMessage}`);
  }
}

const passed = results.filter(result => result.passed).length;
const failed = results.length - passed;

console.log("\n" + "-".repeat(72));
console.log(`Total: ${results.length} | Passed: ${passed} | Failed: ${failed}`);
console.log("-".repeat(72));

process.exitCode = failed === 0 ? 0 : 1;
