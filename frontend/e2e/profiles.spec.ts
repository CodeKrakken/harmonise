import { expect, test } from "@playwright/test";

test("people can browse role-specific profiles", async ({
  page,
}) => {
  await page.goto("/");

  await page.getByRole("link", {
    name: "The Night Owls",
  }).click();

  await expect(
    page.getByRole("heading", {
      name: "The Night Owls",
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Four vocal microphones."),
  ).toBeVisible();
});

test("registration provides all account types", async ({
  page,
}) => {
  await page.goto("/register");

  await expect(
    page.getByLabel("Account type").locator("option"),
  ).toHaveText([
    "Select an account type",
    "Band",
    "Promoter",
    "Venue",
  ]);
});

test("registration can be corrected and then used to log in", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.clear());
  await page.goto("/register");

  await page.getByLabel("Name").fill("The Night Owls");
  await page.getByLabel("Email").fill("band@example.com");
  await page.getByLabel("Password").fill("short");
  await page.getByLabel("Account type").selectOption("band");
  await page.getByRole("button", {
    name: "Create account",
  }).click();

  await expect(
    page.getByRole("alert"),
  ).toHaveText(
    "Password must be at least 8 characters.",
  );

  await page.getByLabel("Password").fill("stagepass123");
  await page.getByRole("button", {
    name: "Create account",
  }).click();

  await expect(
    page.getByRole("status"),
  ).toHaveText("Account created for The Night Owls.");

  await page.getByRole("link", {
    name: "Sign in",
  }).click();
  await page.getByLabel("Email").fill("band@example.com");
  await page.getByLabel("Password").fill("stagepass123");
  await page.getByRole("button", {
    name: "Sign in",
  }).click();

  await expect(
    page.getByRole("status"),
  ).toHaveText("Signed in as The Night Owls.");
});
