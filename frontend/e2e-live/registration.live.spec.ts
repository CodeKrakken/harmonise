// Live browser tests against the verified test Hasura project and Clerk Development.
// Run only through `npm run e2e:live`.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { createAccountProfileStore } from "../../backend/hasura/accountProfileStore";
import { createHasuraClient } from "../../backend/hasura/hasuraClient";
import { readLedger, registerJournaledClerkUser } from "../../backend/hasura/disposableLedger";
import { loadLiveTestConfig } from "../../backend/hasura/liveTestConfig";
import { refuseUnpreparedLiveTests } from "../../backend/hasura/isolatedTestGuard";

refuseUnpreparedLiveTests();
const config = loadLiveTestConfig((path) => readFileSync(path, "utf8"));
const ledgerPath = process.env.HARMONISE_DISPOSABLE_LEDGER_PATH ?? "";
const instanceId = process.env.HARMONISE_DISPOSABLE_CLERK_INSTANCE_ID ?? "";
const run = readLedger(ledgerPath).header.runId;
const email = `hm+clerk_test_${run}_band@example.com`;
const password = `Hm-${randomUUID()}-Aa1!`;
const username = `Live E2E ${run}`;
let provisionRequests = 0;
let registeredUserId: string | undefined;

async function fillPassword(page: Page) {
  try {
    await page.getByLabel("Password").fill(password);
  } catch {
    throw new Error("Browser sign-in password entry failed.");
  }
}

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await fillPassword(page);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
}

async function trackProvisioning(page: Page) {
  await page.route(config.endpoint, async (route) => {
    if (route.request().postData()?.includes("ProvisionAccount")) provisionRequests += 1;
    await route.continue();
  });
}

async function storedAccount(page: Page, userId: string) {
  const session = await page.evaluate(async () => {
    const clerk = (window as Window & { Clerk?: {
      user?: { id: string } | null;
      session?: { getToken(options: { template: string }): Promise<string | null> } | null;
    } }).Clerk;
    return { userId: clerk?.user?.id, token: await clerk?.session?.getToken({ template: "hasura" }) };
  });
  if (session.userId !== userId || !session.token) throw new Error("Browser session does not match the journaled user.");
  const store = createAccountProfileStore(createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => session.token ?? null,
  }));
  return { userId, account: await store.getAccountById(userId) };
}

test("registers, verifies, provisions once, and persists across reloads and signing out and in", async ({ page }) => {
  await trackProvisioning(page);
  const userId = await registerJournaledClerkUser(
    ledgerPath, run, instanceId, "band", config.clerkSecretKey, password, username, page, config.endpoint,
  );
  registeredUserId = userId;
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await storedAccount(page, userId)).account?.accountType, { timeout: 30_000 })
    .toBe("band");
  const { account } = await storedAccount(page, userId);
  expect(account).toMatchObject({ id: userId, accountType: "band", email });
  expect(provisionRequests).toBe(1);

  await page.reload();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
  await signIn(page);

  expect((await storedAccount(page, userId)).account?.id).toBe(userId);
  expect(provisionRequests).toBe(1);
});

// A first sign-in from a new browser needs an email code (`needs_client_trust`).
// Clerk's fixed test code 424242 works for +clerk_test addresses; this test needs
// the account created by the registration test above, so it runs after it.
test("signs in from a separate browser session using the device verification code", async ({ browser }) => {
  if (!registeredUserId) throw new Error("A verified, journaled registration is required.");
  const context = await browser.newContext();
  const page = await context.newPage();
  await trackProvisioning(page);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await fillPassword(page);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Verification code").fill("424242");
  await page.getByRole("button", { name: "Verify device" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
  expect((await storedAccount(page, registeredUserId)).account?.id).toBe(registeredUserId);
  expect(provisionRequests).toBe(1);
  await context.close();
});
