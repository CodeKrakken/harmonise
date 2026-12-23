import test from "node:test";
import assert from "node:assert/strict";
import { extractCode, gmailCandidate, MailboxTimeoutError, microsoftCandidate, pollCode, providerFor } from "./mailbox.mjs";

const email = "fixture@example.test";
const sender = "clerk@example.test";
const after = Date.parse("2030-01-01T12:00:00Z");
const body = "Your device verification code is 135790.";
const gmail = {
  internalDate: String(after + 1000),
  payload: {
    mimeType: "text/plain",
    headers: [
      { name: "To", value: `Fixture <${email}>` },
      { name: "From", value: `Clerk <${sender}>` },
      { name: "Subject", value: "Verify your device" },
    ],
    body: { data: Buffer.from(body).toString("base64url") },
  },
};
const microsoft = {
  receivedDateTime: new Date(after + 1000).toISOString(),
  from: { emailAddress: { address: sender } },
  toRecipients: [{ emailAddress: { address: email } }],
  subject: "Verify your device",
  body: { content: body },
};

test("maps supported fixture inboxes to their provider", () => {
  assert.equal(providerFor("test@gmail.com"), "google");
  assert.equal(providerFor("test@hotmail.com"), "microsoft");
  assert.throws(() => providerFor("test@example.test"));
});

test("accepts only a unique verification code, ignoring HTML styles", () => {
  assert.equal(extractCode("Verify device", "<style>color:#123456</style><p>Code: 135790</p>"), "135790");
  assert.equal(extractCode("Weekly newsletter", "Number 135790"), undefined);
  assert.equal(extractCode("Verify device", "Codes 135790 and 246802"), undefined);
});

for (const [name, candidate, message] of [
  ["Gmail", gmailCandidate, gmail],
  ["Microsoft", microsoftCandidate, microsoft],
]) {
  test(`${name} requires the right sender, recipient and current attempt`, () => {
    assert.equal(candidate(message, email, sender, after), "135790");
    assert.equal(candidate(message, "other@example.test", sender, after), undefined);
    assert.equal(candidate(message, email, "other@example.test", after), undefined);
    assert.equal(candidate(message, email, sender, after + 2000), undefined);
  });
}

test("polls Gmail again after a delayed message and ignores an older message", async () => {
  let lists = 0;
  let waits = 0;
  const code = await pollCode("band", email, { provider: "google" }, sender, after, 1000, {
    getToken: async () => "fake-token",
    wait: async () => { waits += 1; },
    request: async (url) => {
      if (url.includes("?format=full")) return lists === 1 ? { ...gmail, internalDate: String(after - 1) } : gmail;
      lists += 1;
      return { messages: [{ id: "fake-message-id" }] };
    },
  });
  assert.equal(code, "135790");
  assert.equal(waits, 1);
});

test("polls Graph through transient failures without returning unrelated mail", async () => {
  let calls = 0;
  const code = await pollCode("venue", email, { provider: "microsoft" }, sender, after, 1000, {
    getToken: async () => "fake-token",
    wait: async () => {},
    request: async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error("temporary"), { retryable: true });
      return { value: [{ ...microsoft, from: { emailAddress: { address: "other@example.test" } } }, microsoft] };
    },
  });
  assert.equal(code, "135790");
  assert.equal(calls, 2);
});

test("reports a mailbox timeout without treating it as success", async () => {
  await assert.rejects(pollCode("band", email, { provider: "google" }, sender, after, 0), MailboxTimeoutError);
});
