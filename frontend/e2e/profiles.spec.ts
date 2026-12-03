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
  await page.goto("/");
  await page.getByRole("link", {
    name: "Join",
  }).click();

  await expect(
    page.getByLabel("Account type").locator("option"),
  ).toHaveText([
    "Choose",
    "Band",
    "Promoter",
    "Venue",
  ]);
});

test("registration can be corrected and then used to log in", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", {
    name: "Join",
  }).click();

  await page.getByLabel("Name").fill("The Night Owls");
  await page.getByLabel("Email").fill("band@example.com");
  await page.getByLabel("Password").fill("short");
  await page.getByLabel("Account type").selectOption("band");
  await page.getByRole("button", {
    name: "Join",
  }).click();

  await expect(
    page.getByRole("alert"),
  ).toHaveText(
    "Password must be at least 8 characters.",
  );

  await page.getByLabel("Password").fill("stagepass123");
  await page.getByRole("button", {
    name: "Join",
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

  await page.getByRole("link", {
    name: "Events",
  }).click();
  await expect(
    page.getByRole("button", {
      name: "Create event",
    }),
  ).toHaveCount(0);
  
});

test("promoters can publish and browse an event", async ({
  page,
}) => {
  await page.goto("/");

  await page.getByRole("link", {
    name: "Join",
  }).click();
  await page.getByLabel("Name").fill("North Star");
  await page.getByLabel("Email")
    .fill("northstar@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByLabel("Account type")
    .selectOption("promoter");
  await page.getByRole("button", {
    name: "Join",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Account created for North Star.");

  await page.getByRole("link", {
    name: "Sign in",
  }).click();
  await page.getByLabel("Email")
    .fill("northstar@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByRole("button", {
    name: "Sign in",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Signed in as North Star.");

  await page.getByRole("link", {
    name: "Events",
  }).click();
  await page.getByRole("button", {
    name: "Create event",
  }).click();

  await page.getByLabel("Event title")
    .fill("February Soul Session");
  await page.getByLabel("Description")
    .fill("A night of independent soul music.");
  await page.getByLabel("Date and time")
    .fill("2027-02-14T19:00");
  await page.getByLabel("Location")
    .fill("Camden, London");
  await page.getByLabel("Ticket price (£)")
    .fill("12");
  await page.getByLabel("Capacity")
    .fill("100");
  await page.getByLabel("Venue")
    .selectOption("");

  await page.getByLabel("Slot title")
    .fill("Opening act");
  await page.getByLabel("Genre")
    .fill("Soul");
  await page.getByLabel("Slot start time")
    .fill("19:30");
  await page.getByLabel("Slot duration (minutes)")
    .fill("45");
  await page.getByLabel("Financial arrangement")
    .selectOption("fixed_fee");
  await page.getByLabel("Fixed fee (£)")
    .fill("50");

  await page.getByRole("button", {
    name: "Publish event",
  }).click();

  await expect(page.getByRole("status"))
    .toHaveText("Event published.");
  await expect(
    page.getByRole("heading", {
      name: "February Soul Session",
    }),
  ).toBeVisible();
  await expect(
    page.getByText("No venue booked through Backline"),
  ).toBeVisible();
  await expect(
    page.getByText("Fixed fee £50.00"),
  ).toBeVisible();
});
