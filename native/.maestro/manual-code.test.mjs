import test from "node:test";
import assert from "node:assert/strict";
import { requestManualCode, requestManualPassword } from "./manual-code.mjs";

test("accepts a code only through the local form without echoing it", async () => {
  let ready;
  const urlReady = new Promise((resolve) => { ready = resolve; });
  const result = requestManualCode("band", { timeout: 5000, onReady: ready });
  const url = await urlReady;
  const origin = new URL(url).origin;
  assert.equal((await fetch(url)).status, 200);
  assert.equal((await fetch(url, { method: "POST", headers: {
    Origin: "https://other.example", "Content-Type": "application/x-www-form-urlencoded",
  }, body: "code=135790" })).status, 403);
  assert.equal((await fetch(url, { method: "POST", headers: {
    Origin: origin, "Content-Type": "application/x-www-form-urlencoded",
  }, body: "code=invalid" })).status, 400);
  const response = await fetch(url, { method: "POST", headers: {
    Origin: "null", "Content-Type": "application/x-www-form-urlencoded",
  }, body: "code=135790" });
  assert.equal(response.status, 200);
  assert.doesNotMatch(await response.text(), /135790/);
  assert.equal(await result, "135790");
});

test("times out without accepting a code", async () => {
  await assert.rejects(requestManualCode("venue", { timeout: 10, onReady: () => {} }), /timed out/);
});

test("accepts a fixture password only through the local form without echoing it", async () => {
  let ready;
  const urlReady = new Promise((resolve) => { ready = resolve; });
  const result = requestManualPassword("promoter", { timeout: 5000, onReady: ready });
  const url = await urlReady;
  const origin = new URL(url).origin;
  const form = await fetch(url);
  assert.match(await form.text(), /type="password"/);
  const headers = { Origin: origin, "Content-Type": "application/x-www-form-urlencoded" };
  assert.equal((await fetch(url, { method: "POST", headers, body: "password=" })).status, 400);
  assert.equal((await fetch(url, { method: "POST", headers, body: "password=first&password=second" })).status, 400);
  const response = await fetch(url, { method: "POST", headers, body: "password=Example%26password%21" });
  assert.equal(response.status, 200);
  assert.doesNotMatch(await response.text(), /Example|password!/);
  assert.equal(await result, "Example&password!");
});
