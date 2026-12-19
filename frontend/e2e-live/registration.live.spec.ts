import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import pg from "pg";
import { expect, test } from "@playwright/test";

import { refuseUnpreparedLiveTests } from "../../backend/hasura/isolatedTestGuard";

refuseUnpreparedLiveTests();

const env = parseEnv(readFileSync("frontend/.env.test.local", "utf8"));
const clerkSecret = env.CLERK_SECRET_KEY;
const ownerUrl = env.NEON_DISPOSABLE_OWNER_DATABASE_URL;

function clerkHeaders(): Record<string, string> {
  if (!clerkSecret?.startsWith("sk_test_")) throw new Error("A Clerk Development secret is required.");
  return {
    authorization: `Bearer ${clerkSecret}`,
    "Clerk-API-Version": "2024-10-01",
    "content-type": "application/json",
  };
}

async function findClerkUser(email: string): Promise<{ id: string } | undefined> {
  const response = await fetch(
    `https://api.clerk.com/v1/users?email_address=${encodeURIComponent(email)}`,
    { headers: clerkHeaders(), redirect: "error", signal: AbortSignal.timeout(15_000) },
  );
  if (!response.ok) throw new Error("Clerk exact-email lookup failed.");
  const users: unknown = await response.json();
  if (!Array.isArray(users) || users.length > 1) throw new Error("Clerk exact-email lookup was ambiguous.");
  if (users.length === 0) return undefined;
  const user = users[0];
  if (typeof user !== "object" || user === null || typeof (user as { id?: unknown }).id !== "string") {
    throw new Error("Clerk exact-email lookup returned incomplete evidence.");
  }
  return { id: (user as { id: string }).id };
}

async function deleteExactDatabaseFixture(userId: string): Promise<void> {
  if (!ownerUrl) throw new Error("The isolated database owner URL is unavailable.");
  const client = new pg.Client({
    connectionString: ownerUrl,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 10_000,
    statement_timeout: 15_000,
  });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM public.band_profiles WHERE profile_id = $1", [userId]);
    await client.query("DELETE FROM public.profiles WHERE id = $1", [userId]);
    await client.query("DELETE FROM public.user_accounts WHERE id = $1", [userId]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

async function deleteExactClerkUser(userId: string, email: string): Promise<void> {
  const current = await findClerkUser(email);
  if (!current) return;
  if (current.id !== userId) throw new Error("Refused to delete a Clerk user with mismatched identity.");
  const sessionsResponse = await fetch(
    `https://api.clerk.com/v1/sessions?user_id=${encodeURIComponent(userId)}&limit=100`,
    { headers: clerkHeaders(), redirect: "error", signal: AbortSignal.timeout(15_000) },
  );
  if (sessionsResponse.ok) {
    const sessions: unknown = await sessionsResponse.json();
    if (Array.isArray(sessions)) {
      for (const session of sessions) {
        if (typeof session === "object" && session !== null &&
            typeof (session as { id?: unknown }).id === "string") {
          await fetch(
            `https://api.clerk.com/v1/sessions/${encodeURIComponent((session as { id: string }).id)}/revoke`,
            { method: "POST", headers: clerkHeaders(), body: "{}", redirect: "error", signal: AbortSignal.timeout(15_000) },
          ).catch(() => undefined);
        }
      }
    }
  }
  const deleteResponse = await fetch(
    `https://api.clerk.com/v1/users/${encodeURIComponent(userId)}`,
    { method: "DELETE", headers: clerkHeaders(), redirect: "error", signal: AbortSignal.timeout(15_000) },
  );
  if (!deleteResponse.ok) throw new Error("Exact Clerk fixture deletion failed.");
}

test("registers, persists and signs out a run-owned live band account", async ({ browser, page }) => {
  const runId = randomUUID().replaceAll("-", "");
  const email = `hm+clerk_test_${runId}_band@example.com`;
  const username = `Live Test ${runId.slice(0, 8)}`;
  const description = `Run-owned profile ${runId}`;
  const password = `H!${randomBytes(24).toString("base64url")}A9`;
  let userId = "";

  try {
    await page.goto("/register");
    await expect(page.getByRole("form", { name: "Registration form" })).toBeVisible();
    await page.getByLabel("Username").fill(username);
    await page.getByLabel("Account type").selectOption("band");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Join" }).click();
    await expect(page.getByLabel("Verification code")).toBeVisible({ timeout: 30_000 });
    await page.getByLabel("Verification code").fill("424242");
    await page.getByRole("button", { name: "Verify email" }).click();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("navigation", { name: "Main navigation" }).getByText(username, { exact: true }))
      .toBeVisible({ timeout: 30_000 });

    for (;;) {
      const found = await findClerkUser(email);
      if (found) {
        userId = found.id;
        break;
      }
      await page.waitForTimeout(250);
    }

    await page.getByRole("link", { name: "Edit profile" }).click();
    await page.getByLabel("Location").fill("London");
    await page.getByLabel("Description").fill(description);
    await page.getByLabel("Genre").fill("Jazz");
    await page.getByRole("button", { name: "Save profile" }).click();
    await expect(page.getByText(description, { exact: true })).toBeVisible({ timeout: 30_000 });

    await page.reload();
    await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();

    const fresh = await browser.newContext();
    try {
      const freshPage = await fresh.newPage();
      await freshPage.goto("/login");
      await freshPage.getByLabel("Email").fill(email);
      await freshPage.getByLabel("Password").fill(password);
      await freshPage.getByRole("button", { name: "Sign in" }).click();

      const signedOut = freshPage.getByRole("button", { name: "Sign out" });
      const deviceCode = freshPage.getByLabel("Verification code");
      const outcome = await Promise.race([
        signedOut.waitFor({ state: "visible", timeout: 30_000 }).then(() => "signed-in"),
        deviceCode.waitFor({ state: "visible", timeout: 30_000 }).then(() => "device"),
      ]);
      if (outcome === "device") {
        await freshPage.getByLabel("Verification code").fill("424242");
        await freshPage.getByRole("button", { name: "Verify device" }).click();
        await expect(signedOut).toBeVisible({ timeout: 30_000 });
      }

      await expect(signedOut).toBeVisible({ timeout: 30_000 });
      await freshPage.reload();
      await expect(freshPage.getByRole("button", { name: "Sign out" })).toBeVisible({ timeout: 30_000 });
      await expect(freshPage.getByRole("navigation", { name: "Main navigation" }).getByText(username, { exact: true }))
        .toBeVisible({ timeout: 30_000 });
      await freshPage.goto(`/profiles/${userId}`);
      await expect(freshPage.getByRole("heading", { name: username, exact: true }))
        .toBeVisible({ timeout: 30_000 });
      await expect(freshPage.getByText(description, { exact: true })).toBeVisible();
      await freshPage.getByRole("button", { name: "Sign out" }).click();
    } finally {
      await fresh.close();
    }
  } finally {
    if (!userId) {
      const found = await findClerkUser(email).catch(() => undefined);
      userId = found?.id ?? "";
    }
    if (userId) {
      const cleanupErrors: unknown[] = [];
      try {
        await deleteExactDatabaseFixture(userId);
      } catch (error) {
        cleanupErrors.push(error);
      }
      try {
        await deleteExactClerkUser(userId, email);
      } catch (error) {
        cleanupErrors.push(error);
      }
      if (cleanupErrors.length === 1) throw cleanupErrors[0];
      if (cleanupErrors.length > 1) throw new AggregateError(cleanupErrors, "Live fixture cleanup failed.");
    }
  }
});
