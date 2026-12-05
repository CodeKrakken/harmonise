import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

test("shared gig preview retries backend errors without local fallback", async ({
  page,
}) => {
  let calls = 0;
  await page.addInitScript(() => {
    localStorage.setItem("live-music-events", JSON.stringify([{
      title: "Local-only event",
    }]));
  });
  await page.route("**/__shared-test-graphql", async (route) => {
    calls += 1;
    await route.fulfill({
      json: calls === 1
        ? { errors: [{ message: "Backend unavailable." }] }
        : { data: { events: [{
          id: "11111111-1111-4111-8111-111111111111",
          promoter_id: "promoter",
          title: "Shared soul night",
          description: "Independent music",
          starts_at: "2027-07-14T23:30:00Z",
          location: "Camden",
          ticket_price_pence: 1200,
          capacity: 100,
          status: "open",
          performance_slots: [{
            id: "22222222-2222-4222-8222-222222222222",
            title: "Opening act",
            genre: "Soul",
            start_time: "19:30:00",
            duration_minutes: 45,
            financial_terms: { type: "fixed_fee", amountPence: 5000 },
            status: "available",
          }],
          accepted_event_venues: [],
        }] } },
    });
  });
  await page.goto("/e2e/shared-events-preview.html");
  await expect(page.getByRole("alert")).toContainText("Backend unavailable.");
  await expect(page.getByText("Local-only event")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Shared soul night")).toBeVisible();
  await page.getByLabel("Filter by date").fill("2027-07-15");
  await expect(page.getByText("Shared soul night")).toBeVisible();
  await page.getByLabel("Filter by genre").fill("Jazz");
  await expect(page.getByText("No available gigs match your filters."))
    .toBeVisible();
});

test.describe("London event times", () => {
  test.use({ timezoneId: "America/Los_Angeles" });

  test("explains clock changes and lets promoters choose a repeated time", async ({
    page,
  }) => {
    await page.goto("/");
    await registerAccount(page, {
      username: "London Times",
      email: "london-times@example.com",
      accountType: "promoter",
    });
    await signIn(page, "london-times@example.com");
    await page.getByRole("link", { name: "Events" }).click();
    await page.getByRole("button", { name: "Create event" }).click();
    await page.getByLabel("Event title").fill("Clock change show");
    await page.getByLabel("Description").fill("Live music");
    await page.getByLabel("Date and time").fill("2027-03-28T01:30");
    await page.getByLabel("Location", { exact: true }).fill("London");
    await page.getByLabel("Ticket price (£)").fill("12");
    await page.getByLabel("Capacity").fill("100");
    await page.getByLabel("Slot title").fill("Opening act");
    await page.getByLabel("Genre", { exact: true }).fill("Soul");
    await page.getByLabel("Slot start time").fill("19:30");
    await page.getByLabel("Slot duration (minutes)").fill("45");
    await page.getByLabel("Fixed fee (£)").fill("50");
    await page.getByRole("button", { name: "Publish event" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "This London time does not exist when the clocks go forward.",
    );

    await page.getByLabel("Date and time").fill("2027-10-31T01:30");
    await page.getByRole("button", { name: "Publish event" }).click();
    await expect(page.getByRole("alert")).toContainText(
      "This London time occurs twice.",
    );
    await page.getByRole("radio", { name: /Second occurrence/ }).check();
    await page.getByRole("button", { name: "Publish event" }).click();
    await expect(page.getByRole("status")).toHaveText("Event published.");
    await expect(page.getByText(/31\/10\/2027, 0?1:30:00 GMT/))
      .toBeVisible();
  });
});

type AccountInput = {
  username: string;
  email: string;
  accountType: "band" | "promoter" | "venue";
};

async function registerAccount(
  page: Page,
  account: AccountInput,
): Promise<void> {
  await page.getByRole("link", { name: "Join" }).click();
  const form = page.getByRole("form", {
    name: "Registration form",
  });
  await expect(form).toBeVisible();
  await form.getByLabel("Username").fill(account.username);
  await form.getByLabel("Email").fill(account.email);
  await form.getByLabel("Password").fill("stagepass123");
  await form.getByLabel("Account type")
    .selectOption(account.accountType);
  await form.getByRole("button", { name: "Join" }).click();
  await expect(page.getByRole("status"))
    .toHaveText(`Account created for ${account.username}.`);
}

async function signIn(
  page: Page,
  email: string,
  password = "stagepass123",
): Promise<void> {
  await page.getByRole("link", { name: "Sign in" }).click();
  const form = page.getByRole("form", {
    name: "Sign-in form",
  });
  await expect(form).toBeVisible();
  await form.getByLabel("Email").fill(email);
  await form.getByLabel("Password").fill(password);
  await form.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("status"))
    .toHaveText(/Signed in as/);
}

async function signOut(
  page: Page,
): Promise<void> {
  await page.getByRole("button", { name: "Sign out" }).click();
}

async function createEvent(
  page: Page,
  options: {
    title: string;
    arrangement: string;
    fixedFee?: string;
    revenuePercentage?: string;
    guaranteedMinimum?: string;
    capacity?: string;
    startsAt?: string;
  },
): Promise<void> {
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", { name: "Create event" }).click();
  await page.getByLabel("Event title").fill(options.title);
  await page.getByLabel("Description").fill("A live music night.");
  await page.getByLabel("Date and time")
    .fill(options.startsAt ?? "2027-04-14T19:00");
  await page.getByLabel("Location", { exact: true }).fill("Camden, London");
  await page.getByLabel("Ticket price (£)").fill("12");
  await page.getByLabel("Capacity")
    .fill(options.capacity ?? "100");
  await page.getByLabel("Slot title").fill("Opening act");
  await page.getByLabel("Genre", { exact: true }).fill("Soul");
  await page.getByLabel("Slot start time").fill("19:30");
  await page.getByLabel("Slot duration (minutes)").fill("45");
  await page.getByLabel("Financial arrangement")
    .selectOption(options.arrangement);

  if (options.fixedFee) {
    await page.getByLabel("Fixed fee (£)").fill(options.fixedFee);
  }
  if (options.guaranteedMinimum) {
    await page.getByLabel("Guaranteed minimum (£)")
      .fill(options.guaranteedMinimum);
  }
  if (options.revenuePercentage) {
    await page.getByLabel("Revenue percentage (%)")
      .fill(options.revenuePercentage);
  }

  await page.getByRole("button", { name: "Publish event" }).click();
  await expect(page.getByRole("status")).toHaveText("Event published.");
}

function pastDateTimeInput(): string {
  const yesterday = new Date(Date.now() - 86_400_000);
  const localDate = new Date(
    yesterday.getTime() -
      yesterday.getTimezoneOffset() * 60_000,
  );

  return localDate.toISOString().slice(0, 16);
}

async function submitReview(
  page: Page,
  revieweeName: string,
  rating: string,
): Promise<void> {
  const form = page.getByRole("form", {
    name: `Review ${revieweeName}`,
  });

  for (const category of [
    "Reliability",
    "Communication",
    "Professionalism",
    "Payment reliability",
    "Organisation",
    "Fairness",
  ]) {
    await form.getByLabel(category, { exact: true })
      .selectOption(rating);
  }

  await form.getByLabel("Written feedback")
    .fill("A positive and professional experience.");
  await form.getByRole("button", {
    name: `Submit review for ${revieweeName}`,
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText(`Review submitted for ${revieweeName}.`);
}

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

  await page.getByRole("article").click();
  await expect(
    page.getByRole("link", { name: /The Night Owls/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /North Star Sessions/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /The Lantern Room/ }),
  ).toBeVisible();

  await page.getByRole("link", { name: /The Night Owls/ }).click();
  const websiteLink = page.getByRole("link", {
    name: "Website",
  });
  await websiteLink.evaluate((link) => {
    link.addEventListener(
      "click",
      (event) => event.preventDefault(),
      { once: true },
    );
  });
  await websiteLink.click();
  await expect(
    page.getByRole("heading", { name: "The Night Owls" }),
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

test("registration creates a persistent profile that can be opened", async ({
  page,
}) => {
  await page.goto("/");
  await registerAccount(page, {
    username: "Harbour Test Venue",
    email: "bookings@harbour-test.example",
    accountType: "venue",
  });

  await page.reload();
  await page.getByRole("link", { name: "Harmonise" }).click();
  const profileLink = page.getByRole("link", {
    name: /Harbour Test Venue/,
  });
  await expect(profileLink).toBeVisible();
  await expect(
    page.getByRole("link", { name: /The Night Owls/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /North Star Sessions/ }),
  ).toBeVisible();
  await profileLink.click();

  await expect(
    page.getByRole("heading", { name: "Harbour Test Venue" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Profile not found" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Contact" }),
  ).toHaveAttribute(
    "href",
    "mailto:bookings@harbour-test.example",
  );

  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Harbour Test Venue" }),
  ).toBeVisible();

  await page.getByRole("link", { name: "Events" }).click();
  await expect(
    page.getByRole("button", { name: "Create event" }),
  ).toHaveCount(0);
});

test("registration rejects duplicate email and login rejects incorrect credentials", async ({
  page,
}) => {
  await page.goto("/");
  await registerAccount(page, {
    username: "North Star",
    email: "northstar@example.com",
    accountType: "promoter",
  });

  await page.getByRole("link", { name: "Join" }).click();
  const registrationForm = page.getByRole("form", {
    name: "Registration form",
  });
  await expect(registrationForm).toBeVisible();
  await registrationForm.getByLabel("Username")
    .fill("Another North Star");
  await registrationForm.getByLabel("Email")
    .fill("NorthStar@example.com");
  await registrationForm.getByLabel("Password")
    .fill("stagepass123");
  await registrationForm.getByLabel("Account type")
    .selectOption("promoter");
  await registrationForm.getByRole("button", {
    name: "Join",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("An account already uses that email.");

  await page.getByRole("link", { name: "Sign in" }).click();
  const signInForm = page.getByRole("form", {
    name: "Sign-in form",
  });
  await expect(signInForm).toBeVisible();
  await signInForm.getByLabel("Email")
    .fill("northstar@example.com");
  await signInForm.getByLabel("Password")
    .fill("wrongpassword");
  await signInForm.getByRole("button", {
    name: "Sign in",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Email or password is incorrect.");

  await signInForm.getByLabel("Password")
    .fill("stagepass123");
  await signInForm.getByRole("button", {
    name: "Sign in",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Signed in as North Star.");
});

test("registration can be corrected and then used to log in", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("link", {
    name: "Join",
  }).click();

  const registrationForm = page.getByRole("form", {
    name: "Registration form",
  });
  await expect(registrationForm).toBeVisible();
  await registrationForm.getByLabel("Username")
    .fill("The Night Owls");
  await registrationForm.getByLabel("Email")
    .fill("band@example.com");
  await registrationForm.getByLabel("Password").fill("short");
  await registrationForm.getByLabel("Account type")
    .selectOption("band");
  await registrationForm.getByRole("button", {
    name: "Join",
  }).click();

  await expect(
    page.getByRole("alert"),
  ).toHaveText(
    "Password must be at least 8 characters.",
  );

  await registrationForm.getByLabel("Password")
    .fill("stagepass123");
  await registrationForm.getByRole("button", {
    name: "Join",
  }).click();

  await expect(
    page.getByRole("status"),
  ).toHaveText("Account created for The Night Owls.");

  await page.getByRole("link", {
    name: "Sign in",
  }).click();
  const signInForm = page.getByRole("form", {
    name: "Sign-in form",
  });
  await expect(signInForm).toBeVisible();
  await signInForm.getByLabel("Email").fill("band@example.com");
  await signInForm.getByLabel("Password")
    .fill("stagepass123");
  await signInForm.getByRole("button", {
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
  await registerAccount(page, {
    username: "North Star",
    email: "northstar@example.com",
    accountType: "promoter",
  });
  await signIn(page, "northstar@example.com");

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
    page.getByText("No venue booked through Harmonise"),
  ).toHaveCount(2);
  await expect(
    page.getByText("65% door split"),
  ).toBeVisible();

  await page.getByRole("button", {
    name: "Sign out",
  }).click();
  await registerAccount(page, {
    username: "The Night Owls",
    email: "nightowls@example.com",
    accountType: "band",
  });
  await signIn(page, "nightowls@example.com");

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
  await page.getByLabel("Filter by location").fill("Brighton");
  await expect(
    page.getByText("No available gigs match your filters."),
  ).toBeVisible();
  await page.getByLabel("Filter by location").fill("camden");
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
  await registerAccount(page, {
    username: "Second Band",
    email: "secondband@example.com",
    accountType: "band",
  });
  await signIn(page, "secondband@example.com");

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
  await signIn(page, "northstar@example.com");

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
  await signIn(page, "nightowls@example.com");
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
  await signIn(page, "northstar@example.com");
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

test("event participants review one another after completion", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto("/");

  await registerAccount(page, {
    username: "Review Venue",
    email: "review-venue@example.com",
    accountType: "venue",
  });
  await signIn(page, "review-venue@example.com");
  await signOut(page);

  await registerAccount(page, {
    username: "Review Band",
    email: "review-band@example.com",
    accountType: "band",
  });
  await signIn(page, "review-band@example.com");
  await signOut(page);

  await registerAccount(page, {
    username: "Review Promoter",
    email: "review-promoter@example.com",
    accountType: "promoter",
  });
  await signIn(page, "review-promoter@example.com");

  await createEvent(page, {
    title: "Completed Review Night",
    arrangement: "fixed_fee",
    startsAt: pastDateTimeInput(),
    fixedFee: "50",
  });
  await page.getByLabel("Venue for Completed Review Night")
    .selectOption({ label: "Review Venue" });
  await page.getByRole("button", {
    name: "Request venue for Completed Review Night",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue request sent for Completed Review Night.");

  await signOut(page);
  await signIn(page, "review-venue@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", {
    name: "Accept venue request for Completed Review Night",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue booking confirmed.");
  await signOut(page);

  await signIn(page, "review-band@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", {
    name: "Apply for Opening act",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Application sent for Opening act.");

  await signOut(page);
  await signIn(page, "review-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", {
    name: "Invite Review Band for Opening act",
  }).click();

  await signOut(page);
  await signIn(page, "review-band@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", {
    name: "Accept invitation for Opening act",
  }).click();

  await expect(page.getByRole("form", {
    name: "Review Review Promoter",
  })).toHaveCount(0);

  await signOut(page);
  await signIn(page, "review-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", {
    name: "Mark Completed Review Night complete",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Event marked as completed.");

  await submitReview(page, "Review Band", "5");
  await submitReview(page, "Review Venue", "5");

  await signOut(page);
  await signIn(page, "review-band@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await submitReview(page, "Review Promoter", "5");
  await submitReview(page, "Review Venue", "4");

  await signOut(page);
  await signIn(page, "review-venue@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await submitReview(page, "Review Promoter", "3");
  await submitReview(page, "Review Band", "3");

  await page.getByRole("link", { name: "Harmonise" }).click();
  await page.getByRole("link", { name: "Review Band" }).click();
  await expect(page.getByText("4.0 from 2 reviews"))
    .toBeVisible();
  await expect(page.getByRole("region", {
    name: "Reviews",
  })).toContainText("A positive and professional experience.");
});

test("promoters can publish the remaining financial arrangements", async ({
  page,
}) => {
  await page.goto("/");
  await registerAccount(page, {
    username: "Terms Promoter",
    email: "terms@example.com",
    accountType: "promoter",
  });
  await signIn(page, "terms@example.com");

  await createEvent(page, {
    title: "Ticket Revenue Night",
    arrangement: "percentage_ticket_revenue",
    revenuePercentage: "30",
  });
  await expect(page.getByText("30% of ticket revenue"))
    .toBeVisible();

  await createEvent(page, {
    title: "Guaranteed Night",
    arrangement: "guaranteed_minimum_plus_percentage",
    guaranteedMinimum: "25",
    revenuePercentage: "40",
  });
  await expect(page.getByText("£25.00 guarantee + 40%"))
    .toBeVisible();

  await createEvent(page, {
    title: "No Guarantee Night",
    arrangement: "no_guarantee",
  });
  await expect(page.getByText(
    "Opening act · Soul · 19:30 · No guarantee",
  ))
    .toBeVisible();
});

test("a declined invitation releases the slot for another band", async ({
  page,
}) => {
  const bands = [
    {
      username: "First Band",
      email: "first-band@example.com",
      accountType: "band" as const,
    },
    {
      username: "Second Band",
      email: "second-band@example.com",
      accountType: "band" as const,
    },
    {
      username: "Third Band",
      email: "third-band@example.com",
      accountType: "band" as const,
    },
  ];

  await page.goto("/");
  await registerAccount(page, {
    username: "Booking Promoter",
    email: "booking-promoter@example.com",
    accountType: "promoter",
  });
  await signIn(page, "booking-promoter@example.com");
  await createEvent(page, {
    title: "Invitation Journey",
    arrangement: "fixed_fee",
    fixedFee: "50",
  });
  await signOut(page);

  for (const band of bands) {
    await registerAccount(page, band);
    await signIn(page, band.email);
    await page.getByRole("link", { name: "Events" }).click();
    await page.getByRole("button", {
      name: "Apply for Opening act",
    }).click();
    await expect(page.getByRole("status"))
      .toHaveText("Application sent for Opening act.");
    await signOut(page);
  }

  await signIn(page, "booking-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  const inbox = page.getByRole("region", {
    name: "Applications to your events",
  });
  await inbox.getByRole("button", {
    name: "Invite First Band for Opening act",
  }).click();
  await expect(inbox).toContainText("Invitation sent");
  await expect(inbox.getByRole("button", {
    name: "Invite Second Band for Opening act",
  })).toHaveCount(0);
  await signOut(page);

  await signIn(page, bands[0].email);
  await page.getByRole("link", { name: "Events" }).click();
  const invitations = page.getByRole("region", {
    name: "Invitations",
  });
  await invitations.getByRole("button", {
    name: "Decline invitation for Opening act",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Invitation declined for Opening act.");
  await signOut(page);

  await signIn(page, "booking-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  const reviewedInbox = page.getByRole("region", {
    name: "Applications to your events",
  });
  await expect(reviewedInbox.getByRole("listitem")
    .filter({ hasText: "First Band" })).toContainText("Declined");
  await reviewedInbox.getByRole("button", {
    name: "Invite Second Band for Opening act",
  }).click();
  await reviewedInbox.getByRole("button", {
    name: "Decline Third Band application",
  }).click();
  await expect(reviewedInbox.getByRole("listitem")
    .filter({ hasText: "Third Band" })).toContainText("Declined");
  await signOut(page);

  await signIn(page, bands[1].email);
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("region", { name: "Invitations" })
    .getByRole("button", {
      name: "Accept invitation for Opening act",
    }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Booking confirmed for Opening act.");
});

test("venues choose calendar-based or open-date booking requests", async ({
  page,
}) => {
  await page.goto("/");
  await registerAccount(page, {
    username: "Calendar Venue",
    email: "calendar-venue@example.com",
    accountType: "venue",
  });
  await signIn(page, "calendar-venue@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByLabel("Use an availability calendar").check();
  await page.getByLabel("Available date").fill("2027-04-14");
  await page.getByRole("button", {
    name: "Add available date",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue availability updated.");
  await signOut(page);

  await registerAccount(page, {
    username: "Venue Requests Promoter",
    email: "venue-requests-promoter@example.com",
    accountType: "promoter",
  });
  await signIn(page, "venue-requests-promoter@example.com");
  await createEvent(page, {
    title: "Calendar Date Event",
    arrangement: "fixed_fee",
    startsAt: "2027-04-14T19:00",
    fixedFee: "50",
  });
  await page.getByLabel("Venue for Calendar Date Event")
    .selectOption({ label: "Calendar Venue" });
  await page.getByRole("button", {
    name: "Request venue for Calendar Date Event",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue request sent for Calendar Date Event.");
  await signOut(page);

  await signIn(page, "calendar-venue@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  const venueInbox = page.getByRole("region", {
    name: "Venue booking requests",
  });
  await expect(venueInbox).toContainText("A live music night.");
  await expect(venueInbox).toContainText("Camden, London");
  await expect(venueInbox).toContainText("Opening act · Soul · 19:30");
  await page.getByRole("button", {
    name: "Accept venue request for Calendar Date Event",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue booking confirmed.");
  await signOut(page);

  await signIn(page, "venue-requests-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await createEvent(page, {
    title: "Any Date Event",
    arrangement: "fixed_fee",
    startsAt: "2027-04-15T19:00",
    fixedFee: "50",
  });
  await expect(
    page.getByLabel("Venue for Any Date Event")
      .locator("option", { hasText: "Calendar Venue" }),
  ).toHaveCount(0);
  await signOut(page);

  await registerAccount(page, {
    username: "Open Date Venue",
    email: "open-date-venue@example.com",
    accountType: "venue",
  });
  await signIn(page, "open-date-venue@example.com");
  await signOut(page);

  await signIn(page, "venue-requests-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByLabel("Venue for Any Date Event")
    .selectOption({ label: "Open Date Venue" });
  await page.getByRole("button", {
    name: "Request venue for Any Date Event",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue request sent for Any Date Event.");
  await signOut(page);

  await signIn(page, "open-date-venue@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", {
    name: "Reject venue request for Any Date Event",
  }).click();
  await expect(page.getByRole("status"))
    .toHaveText("Venue request rejected.");
});

test("each account type has a distinct dashboard", async ({
  page,
}) => {
  await page.goto("/");

  const accounts: AccountInput[] = [
    {
      username: "Dashboard Band",
      email: "dashboard-band@example.com",
      accountType: "band",
    },
    {
      username: "Dashboard Promoter",
      email: "dashboard-promoter@example.com",
      accountType: "promoter",
    },
    {
      username: "Dashboard Venue",
      email: "dashboard-venue@example.com",
      accountType: "venue",
    },
  ];

  for (const account of accounts) {
    await registerAccount(page, account);
    await signIn(page, account.email);
    await page.getByRole("link", { name: "Dashboard" }).click();
    await expect(page.getByRole("heading", {
      name: `${account.accountType[0].toUpperCase()}${account.accountType.slice(1)} dashboard`,
    })).toBeVisible();
    await expect(page.getByRole("region", {
      name: `${account.accountType[0].toUpperCase()}${account.accountType.slice(1)} dashboard`,
    })).toBeVisible();
    await signOut(page);
  }

  await page.setViewportSize({
    width: 390,
    height: 844,
  });
  await page.goto("/");
  await signIn(page, "dashboard-promoter@example.com");
  await page.getByRole("link", { name: "Dashboard" }).click();
  await expect.poll(
    () => page.evaluate(
      () => document.documentElement.scrollWidth,
    ),
  ).toBeLessThanOrEqual(390);
});

test("guests can reserve tickets and promoters can review reservations", async ({
  page,
}) => {
  await page.goto("/");
  await registerAccount(page, {
    username: "Ticketing Promoter",
    email: "ticketing-promoter@example.com",
    accountType: "promoter",
  });
  await signIn(page, "ticketing-promoter@example.com");
  await createEvent(page, {
    title: "Capacity Test Night",
    arrangement: "fixed_fee",
    fixedFee: "50",
    capacity: "2",
  });
  await signOut(page);

  const checkout = page.getByRole("form", {
    name: "Reserve tickets for Capacity Test Night",
  });
  await checkout.getByLabel("Name").fill("Guest Attendee");
  await checkout.getByLabel("Email")
    .fill("guest@example.com");
  await checkout.getByLabel("Number of tickets").fill("2");
  await checkout.getByRole("button", {
    name: "Reserve tickets",
  }).click();

  await expect(page.getByRole("status"))
    .toContainText("2 tickets reserved");
  await expect(page.getByRole("status"))
    .toContainText("No payment was collected");
  await expect(page.getByText("Sold out"))
    .toBeVisible();

  await signIn(page, "ticketing-promoter@example.com");
  await page.getByRole("link", { name: "Events" }).click();
  const reservations = page.getByRole("region", {
    name: "Ticket reservations",
  });
  await expect(reservations)
    .toContainText("Guest Attendee");
  await expect(reservations)
    .toContainText("guest@example.com");
  await expect(reservations)
    .toContainText("2 tickets");
});
