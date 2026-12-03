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

test("bands can filter gigs and apply for a slot", async ({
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
  await page.getByLabel("Location", { exact: true })
    .fill("Camden, London");
  await page.getByLabel("Ticket price (£)")
    .fill("12");
  await page.getByLabel("Capacity")
    .fill("100");
  await page.getByLabel("Venue")
    .selectOption("");

  await page.getByLabel("Slot title")
    .fill("Opening act");
  await page.getByLabel("Genre", { exact: true })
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
    page.getByText("No venue booked through Harmonise"),
  ).toBeVisible();
  await expect(
    page.getByText("Fixed fee £50.00"),
  ).toBeVisible();

  await page.getByRole("button", {
    name: "Create event",
  }).click();
  await page.getByLabel("Event title")
    .fill("Lantern Room Jazz Night");
  await page.getByLabel("Description")
    .fill("A night of live jazz in Peckham.");
  await page.getByLabel("Date and time")
    .fill("2027-03-16T19:00");
  await page.getByLabel("Location", { exact: true })
    .fill("Peckham, London");
  await page.getByLabel("Ticket price (£)")
    .fill("10");
  await page.getByLabel("Capacity")
    .fill("120");
  await page.getByLabel("Venue")
    .selectOption("venue-lantern-room");

  await page.getByLabel("Slot title")
    .fill("Headline act");
  await page.getByLabel("Genre", { exact: true })
    .fill("Jazz");
  await page.getByLabel("Slot start time")
    .fill("20:00");
  await page.getByLabel("Slot duration (minutes)")
    .fill("60");
  await page.getByLabel("Financial arrangement")
    .selectOption("door_split");
  await page.getByLabel("Band door percentage (%)")
    .fill("65");

  await page.getByRole("button", {
    name: "Publish event",
  }).click();

  await expect(page.getByRole("status"))
    .toHaveText("Event published.");
  await expect(
    page.getByRole("heading", {
      name: "Lantern Room Jazz Night",
    }),
  ).toBeVisible();
  await expect(
    page.getByText("The Lantern Room"),
  ).toBeVisible();
  await expect(
    page.getByText("65% door split"),
  ).toBeVisible();

  await page.getByRole("button", {
    name: "Sign out",
  }).click();
  await page.getByRole("link", {
    name: "Join",
  }).click();
  await page.getByLabel("Name").fill("The Night Owls");
  await page.getByLabel("Email")
    .fill("nightowls@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByLabel("Account type")
    .selectOption("band");
  await page.getByRole("button", {
    name: "Join",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Account created for The Night Owls.");

  await page.getByRole("link", {
    name: "Sign in",
  }).click();
  await page.getByLabel("Email")
    .fill("nightowls@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByRole("button", {
    name: "Sign in",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Signed in as The Night Owls.");

  await page.getByRole("link", {
    name: "Events",
  }).click();
  await page.getByLabel("Filter by location")
    .fill("camden");
  await page.getByLabel("Filter by genre")
    .fill("soul");
  await page.getByLabel("Filter by date")
    .fill("2027-02-14");
  await expect(
    page.getByRole("heading", {
      name: "February Soul Session",
    }),
  ).toBeVisible();

  await page.getByRole("button", {
    name: "Apply for Opening act",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Application sent for Opening act.");
  await expect(
    page.getByText("Application pending"),
  ).toBeVisible();

  await page.getByRole("button", {
    name: "Sign out",
  }).click();
  await page.getByRole("link", {
    name: "Join",
  }).click();
  await page.getByLabel("Name").fill("Second Band");
  await page.getByLabel("Email")
    .fill("secondband@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByLabel("Account type")
    .selectOption("band");
  await page.getByRole("button", {
    name: "Join",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Account created for Second Band.");

  await page.getByRole("link", {
    name: "Sign in",
  }).click();
  await page.getByLabel("Email")
    .fill("secondband@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByRole("button", {
    name: "Sign in",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Signed in as Second Band.");

  await page.getByRole("link", {
    name: "Events",
  }).click();
  await page.getByLabel("Filter by location")
    .fill("camden");
  await page.getByLabel("Filter by genre")
    .fill("soul");
  await page.getByLabel("Filter by date")
    .fill("2027-02-14");
  await page.getByRole("button", {
    name: "Apply for Opening act",
  }).click();
  await expect(
    page.getByRole("status"),
  ).toHaveText("Application sent for Opening act.");

  await page.getByRole("button", {
    name: "Sign out",
  }).click();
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
  const inbox = page.getByRole("region", {
    name: "Applications to your events",
  });
  await expect(
    inbox.getByRole("heading", {
      name: "Applications to your events",
    }),
  ).toBeVisible();
  await expect(inbox).toContainText("The Night Owls");
  await expect(inbox).toContainText("Second Band");
  await expect(inbox).toContainText("February Soul Session");
  await expect(inbox).toContainText("Opening act");
  await expect(inbox).toContainText("Pending");

  await inbox.getByRole("button", {
    name: "Invite The Night Owls for Opening act",
  }).click();
  await expect(inbox).toContainText("Invitation sent");

  await page.getByRole("button", {
    name: "Sign out",
  }).click();
  await page.getByRole("link", {
    name: "Sign in",
  }).click();
  await page.getByLabel("Email")
    .fill("nightowls@example.com");
  await page.getByLabel("Password")
    .fill("stagepass123");
  await page.getByRole("button", {
    name: "Sign in",
  }).click();
  await page.getByRole("link", {
    name: "Events",
  }).click();

  const invitations = page.getByRole("region", {
    name: "Invitations",
  });
  await expect(invitations).toContainText("Opening act");
  await invitations.getByRole("button", {
    name: "Accept invitation for Opening act",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Booking confirmed for Opening act.");

  const bookings = page.getByRole("region", {
    name: "Confirmed bookings",
  });
  await expect(bookings).toContainText(
    "February Soul Session",
  );
  await expect(bookings).toContainText(
    "Fixed fee £50.00",
  );

  await page.getByRole("button", {
    name: "Sign out",
  }).click();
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
  await page.getByRole("link", {
    name: "Events",
  }).click();

  const reviewedInbox = page.getByRole("region", {
    name: "Applications to your events",
  });
  const secondBandApplication = reviewedInbox
    .getByRole("listitem")
    .filter({ hasText: "Second Band" });
  await expect(secondBandApplication)
    .toContainText("Pending");
  await expect(secondBandApplication.getByRole("button", {
    name: /Invite/,
  })).toHaveCount(0);

  await reviewedInbox.getByRole("checkbox", {
    name: "Select application from Second Band for Opening act",
  }).check();
  await reviewedInbox.getByRole("button", {
    name: "Decline selected applications (1)",
  }).click();
  await expect(secondBandApplication)
    .toContainText("Declined");
});
