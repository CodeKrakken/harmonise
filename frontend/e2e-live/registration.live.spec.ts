// Live browser tests against the verified test Hasura project and Clerk Development.
// Run only through `npm run e2e:live`.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { createAccountProfileStore } from "../../backend/hasura/accountProfileStore";
import { createClerkTokenSource } from "../../backend/hasura/clerkTokens";
import { createHasuraClient } from "../../backend/hasura/hasuraClient";
import { loadLiveTestConfig } from "../../backend/hasura/liveTestConfig";

const config = loadLiveTestConfig((path) => readFileSync(path, "utf8"));
const tokens = createClerkTokenSource(config.clerkSecretKey);
const run = randomUUID().slice(0, 8);
const email = `harmonise+clerk_test_${run}@example.com`;
const password = `Hm-${randomUUID()}-Aa1!`;
const username = `Live E2E ${run}`;
let provisionRequests = 0;

async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
}

async function trackProvisioning(page: Page) {
  await page.route(config.endpoint, async (route) => {
    if (route.request().postData()?.includes("ProvisionAccount")) provisionRequests += 1;
    await route.continue();
  });
}

async function storedAccount() {
  const { userId, token } = await tokens.mint(email);
  const store = createAccountProfileStore(createHasuraClient({
    endpoint: config.endpoint,
    getAccessToken: async () => token,
  }));
  return { userId, account: await store.getAccountById(userId) };
}

test.afterAll(async () => {
  // Remove only the user this run created, on the pinned test Clerk and Hasura projects.
  const clerk = (path: string, method: string) => fetch(`https://api.clerk.com/v1${path}`, {
    method,
    headers: { authorization: `Bearer ${config.clerkSecretKey}`, "user-agent": "harmonise-live-tests" },
  });
  const lookup = await clerk(`/users?email_address=${encodeURIComponent(email)}`, "GET");
  const users: unknown = await lookup.json();
  if (!Array.isArray(users) || users.length !== 1) return;
  const id = String((users[0] as { id: unknown }).id);
  if (/^user_\w+$/.test(id)) {
    await fetch(config.endpoint.replace("/v1/graphql", "/v2/query"), {
      method: "POST",
      headers: { "content-type": "application/json", "x-hasura-admin-secret": config.adminSecret },
      body: JSON.stringify({
        type: "run_sql",
        args: { source: "default", sql: `delete from public.user_accounts where id = '${id}'` },
      }),
    });
    await clerk(`/users/${id}`, "DELETE");
  }
});

test("registers, verifies, provisions once, and persists across reloads and signing out and in", async ({ page }) => {
  await trackProvisioning(page);
  await page.goto("/register");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Account type").selectOption("band");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Join" }).click();

  await page.getByLabel("Verification code").fill("424242");
  await page.getByRole("button", { name: "Verify email" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await storedAccount()).account?.accountType, { timeout: 30_000 })
    .toBe("band");
  const { userId, account } = await storedAccount();
  expect(account).toMatchObject({ id: userId, accountType: "band", email });
  expect(provisionRequests).toBe(1);

  await page.reload();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
  await signIn(page);

  expect((await storedAccount()).account?.id).toBe(userId);
  expect(provisionRequests).toBe(1);
});

// A first sign-in from a new browser needs an email code (`needs_client_trust`).
// Clerk's fixed test code 424242 works for +clerk_test addresses; this test needs
// the account created by the registration test above, so it runs after it.
test("signs in from a separate browser session using the device verification code", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await trackProvisioning(page);
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByLabel("Verification code").fill("424242");
  await page.getByRole("button", { name: "Verify device" }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
  expect(provisionRequests).toBe(1);
  await context.close();
});
