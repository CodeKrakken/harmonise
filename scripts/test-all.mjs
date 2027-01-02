import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";

const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const stages = [
  ["Production build", ["run", "build"]],
  ["Main test suite with coverage", ["run", "test:coverage"]],
  ["Location service tests", ["--prefix", "location-service", "test"]],
  ["Native TypeScript check", ["run", "native:typecheck"]],
  ["Native Expo health checks", ["run", "native:check"]],
  ["Offline Maestro tests and validation", ["--prefix", "native", "run", "test:maestro:offline"]],
  ["Live backend integration tests", ["run", "test:live"]],
  ["Android Maestro end-to-end tests", ["--prefix", "native", "run", "test:maestro"]],
];

const results = [];
for (const [name, args] of stages) {
  console.log("\\n" + "=".repeat(72));
  console.log(`STARTING: ${name}`);
  console.log("=".repeat(72));
  const started = performance.now();
  const result = spawnSync(npm, args, {
    stdio: "inherit",
    env: {
      ...process.env,
      ...(name === "Android Maestro end-to-end tests"
        ? { HARMONISE_MAESTRO_CONFIRMATION: "YES_ISOLATED_ONLY" }
        : {}),
    },
  });
  const duration = (performance.now() - started) / 1000;
  const passed = !result.error && result.status === 0;
  results.push({ name, passed, duration, error: result.error?.message });
  console.log(`\\n${passed ? "PASSED" : "FAILED"}: ${name} (${duration.toFixed(1)}s)`);
  if (result.error) console.error(result.error.message);
  else if (result.signal) console.error(`Process terminated by signal ${result.signal}`);
  else if (result.status !== 0) console.error(`Exit code: ${result.status}`);
}

console.log("\\n" + "=".repeat(72));
console.log("FINAL TEST SUITE SUMMARY");
console.log("=".repeat(72));
for (const result of results) {
  console.log(`${result.passed ? "PASS" : "FAIL"}  | ${result.duration.toFixed(1).padStart(7)}s | ${result.name}`);
}
const passed = results.filter((result) => result.passed).length;
const failed = results.length - passed;
console.log("-".repeat(72));
console.log(`Total: ${results.length} | Passed: ${passed} | Failed: ${failed}`);
if (failed) process.exitCode = 1;
