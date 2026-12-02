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
