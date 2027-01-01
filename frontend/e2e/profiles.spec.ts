import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { sampleProfiles } from "../../shared.data";

type VenueWorkflowState = {
  availability: {
    calendarEnabled: boolean;
    availableDates: string[];
  } | null;
  requests: {
    id: string;
    eventId: string;
    eventTitle: string;
    status: "pending" | "accepted" | "rejected";
    requestedAt: string;
    respondedAt: string | null;
  }[];
};

async function routeVenueWorkflow(
  page: Page,
  accountType: "promoter" | "venue",
  state: VenueWorkflowState,
) {
  const expectedToken = `Bearer ${accountType}-token`;
  const events = [{
    id: "11111111-1111-4111-8111-111111111111",
    promoter_id: "promoter",
    title: "Shared venue night",
    description: "Independent live music",
    starts_at: "2100-07-14T18:00:00Z",
    location: "Camden",
    ticket_price_pence: 1200,
    capacity: 100,
    status: "open", cancelled_at: null, status_before_cancellation: null,
    performance_slots: [],
  }, {
    id: "22222222-2222-4222-8222-222222222222",
    promoter_id: "promoter",
    title: "Second shared venue night",
    description: "Independent live music",
    starts_at: "2100-07-15T18:00:00Z",
    location: "Camden",
    ticket_price_pence: 1200,
    capacity: 100,
    status: "open", cancelled_at: null, status_before_cancellation: null,
    performance_slots: [],
  }];
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string;
      variables?: {
        venueId?: string;
        args?: Record<string, unknown>;
      };
    };
    const token = route.request().headers().authorization;
    if (body.query.includes("BookingEvents")) {
      await route.fulfill({ json: { data: { events: events.map((event) => ({
        ...event,
        accepted_event_venues: state.requests.some((request) =>
          request.eventId === event.id && request.status === "accepted")
          ? [{ venue_id: sampleProfiles[2].id }]
          : [],
      })) } } });
      return;
    }
    if (body.query.includes("BookingApplications")) {
      await route.fulfill({ json: { data: { gig_applications: [] } } });
      return;
    }
    if (body.query.includes("VenueRequests")) {
      await route.fulfill({ json: { data: { venue_booking_requests: state.requests.map((request) => ({
        id: request.id,
        event_id: request.eventId,
        event_title: request.eventTitle,
        venue_id: sampleProfiles[2].id,
        promoter_name: "Test promoter",
        status: request.status,
        requested_at: request.requestedAt,
        responded_at: request.respondedAt, status_before_cancellation: null,
        event: { promoter_id: "promoter" },
      })) } } });
      return;
    }
    if (body.query.includes("VenueAvailability")) {
      await route.fulfill({ json: { data: { venue_availability_by_pk: state.availability
        ? {
          venue_id: sampleProfiles[2].id,
          calendar_enabled: state.availability.calendarEnabled,
          available_dates: state.availability.availableDates,
        }
        : null } } });
      return;
    }
    if (body.query.includes("VenueAvailabilities")) {
      await route.fulfill({ json: { data: { venue_availability: state.availability
        ? [{
          venue_id: sampleProfiles[2].id,
          calendar_enabled: state.availability.calendarEnabled,
          available_dates: state.availability.availableDates,
        }]
        : [] } } });
      return;
    }

    const args = body.variables?.args ?? {};
    if (body.query.includes("mutation save_venue_availability")) {
      expect(token).toBe(expectedToken);
      if (typeof args.requested_dates !== "string" ||
        !/^\{(?:\d{4}-\d{2}-\d{2}(?:,\d{4}-\d{2}-\d{2})*)?\}$/.test(args.requested_dates)) {
        throw new Error("Invalid availability date array.");
      }
      const dates = args.requested_dates.slice(1, -1);
      state.availability = {
        calendarEnabled: Boolean(args.requested_calendar_enabled),
        availableDates: dates ? dates.split(",") : [],
      };
      await route.fulfill({
        json: { data: { save_venue_availability: [{
          venue_id: sampleProfiles[2].id,
        }] } },
      });
      return;
    }
    if (body.query.includes("mutation request_venue")) {
      expect(token).toBe(expectedToken);
      expect(args.requested_venue_id).toBe(sampleProfiles[2].id);
      const event = events.find((item) => item.id === args.requested_event_id);
      if (!event) throw new Error("Requested event was not found.");
      const request = {
        id: String(args.request_id),
        eventId: event.id,
        eventTitle: event.title,
        status: "pending",
        requestedAt: `2100-01-${String(state.requests.length + 2).padStart(2, "0")}T10:00:00Z`,
        respondedAt: null,
      } as const;
      state.requests.push({ ...request, status: "pending" });
      await route.fulfill({
        json: { data: { request_venue: [{ id: request.id }] } },
      });
      return;
    }
    if (body.query.includes("mutation respond_to_venue_request")) {
      expect(token).toBe(expectedToken);
      const request = state.requests.find((item) => item.id === args.requested_request_id);
      if (!request || (args.decision !== "accept" && args.decision !== "reject")) {
        throw new Error("Venue request transition was invalid.");
      }
      request.status = args.decision === "accept" ? "accepted" : "rejected";
      request.respondedAt = "2100-01-03T10:00:00Z";
      await route.fulfill({
        json: { data: { respond_to_venue_request: [{
          id: request.id,
        }] } },
      });
      return;
    }
    await route.fulfill({
      status: 500,
      json: { errors: [{ message: "Unexpected venue workflow request" }] },
    });
  });
}

async function routeApplicationWorkflow(
  page: Page,
  application: {
    status: "pending" | "invited" | "accepted";
    id: string;
  },
) {
  const event = {
    id: "11111111-1111-4111-8111-111111111111",
    promoter_id: "promoter",
    title: "Shared soul night",
    description: "Independent live music",
    starts_at: "2100-07-14T19:00:00Z",
    location: "Camden",
    ticket_price_pence: 1200,
    capacity: 100,
    status: "open", cancelled_at: null, status_before_cancellation: null,
    performance_slots: [{
      id: "22222222-2222-4222-8222-222222222222",
      title: "Opening act",
      genre: "Soul",
      start_time: "19:30:00",
      duration_minutes: 45,
      financial_terms: { type: "fixed_fee", amountPence: 5000 },
      status: application.status === "accepted" ? "filled" : "available",
    }],
    accepted_event_venues: [],
  };
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string;
      variables?: { args?: Record<string, unknown> };
    };
    const token = route.request().headers().authorization;
    if (body.query.includes("BookingEvents")) {
      await route.fulfill({ json: { data: { events: [event] } } });
      return;
    }
    if (body.query.includes("BookingApplications")) {
      const visible = token === "Bearer band-token" ||
        token === "Bearer promoter-token";
      await route.fulfill({
        json: {
          data: {
            gig_applications: visible && application.id ? [{
              id: application.id,
              event_id: event.id,
              slot_id: event.performance_slots[0].id,
              band_id: "band",
              band_name: "Test band",
              message: "We would love to play.",
              status: application.status,
              created_at: "2100-01-01T10:00:00Z",
              invited_at: application.status === "pending" ? null : "2100-01-02T10:00:00Z",
              responded_at: application.status === "accepted" ? "2100-01-03T10:00:00Z" : null, status_before_cancellation: null,
              confirmed_bookings: application.status === "accepted" ? [{
                id: "33333333-3333-4333-8333-333333333333",
                application_id: application.id,
                event_id: event.id,
                event_title: event.title,
                slot_id: event.performance_slots[0].id,
                slot_title: event.performance_slots[0].title,
                promoter_id: "promoter",
                band_id: "band",
                band_name: "Test band",
                starts_at: event.starts_at,
                financial_terms: event.performance_slots[0].financial_terms,
                confirmed_at: "2100-01-03T10:00:00Z",
                status: "confirmed",
                cancelled_venue_id: null,
                event: { accepted_event_venues: [] },
              }] : [],
            }] : [],
          },
        },
      });
      return;
    }
    const args = body.variables?.args ?? {};
    if (body.query.includes("apply_to_slot")) {
      expect(token).toBe("Bearer band-token");
      application.status = "pending";
      application.id = String(args.application_id);
      await route.fulfill({ json: { data: { apply_to_slot: [{ id: application.id }] } } });
      return;
    }
    if (body.query.includes("invite_application")) {
      expect(token).toBe("Bearer promoter-token");
      application.status = "invited";
      await route.fulfill({ json: { data: { invite_application: [{ id: application.id }] } } });
      return;
    }
    if (body.query.includes("respond_to_invitation")) {
      expect(token).toBe("Bearer band-token");
      expect(args.decision).toBe("accept");
      application.status = "accepted";
      await route.fulfill({
        json: { data: { respond_to_invitation: [{ id: application.id }] } },
      });
      return;
    }
    await route.fulfill({
      status: 500,
      json: { errors: [{ message: "Unexpected application workflow request" }] },
    });
  });
}

test("visitors choose whether to load an embedded player", async ({ page }) => {
  const profile = { ...sampleProfiles[0], id: "media-band", name: "Media band",
    mediaLinks: [{ label: "Live session", url: "https://www.youtube.com/watch?v=abcdefghijk" }] };
  await page.addInitScript((value) => {
    localStorage.setItem("live-music-profiles", JSON.stringify([value]));
  }, profile);
  let requests = 0;
  await page.route("https://www.youtube-nocookie.com/**", async (route) => {
    requests += 1;
    await route.fulfill({ contentType: "text/html", body: "<title>Test player</title>" });
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/profiles/media-band");
  await expect(page.getByRole("link", { name: "Live session" })).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(requests).toBe(0);
  await page.getByRole("button", { name: "Load YouTube player for Live session" }).click();
  await expect(page.locator("iframe[title='YouTube player for Live session']")).toBeVisible();
  await expect.poll(() => requests).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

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
          status: "open", cancelled_at: null, status_before_cancellation: null,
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

test("separate band and promoter accounts apply, invite and confirm a booking", async ({
  page,
  browser,
}) => {
  const promoterPage = await browser.newPage();
  const application = {
    status: "pending" as "pending" | "invited" | "accepted",
    id: "",
  };
  await routeApplicationWorkflow(page, application);
  await routeApplicationWorkflow(promoterPage, application);

  await page.goto("/e2e/shared-events-preview.html?writes=band");
  await expect(page.getByRole("button", {
    name: "Review applications",
  })).toHaveCount(0);
  await page.getByRole("button", { name: "Apply for Opening act" }).click();
  await expect(page.getByText("Application sent for Opening act."))
    .toBeVisible();
  await expect(page.getByRole("button", {
    name: "Apply for Opening act",
  })).toHaveCount(0);

  await promoterPage.goto("/e2e/shared-events-preview.html?writes=promoter");
  await expect(promoterPage.getByRole("button", {
    name: /apply for/i,
  })).toHaveCount(0);
  await promoterPage.getByRole("button", { name: "Review applications" }).click();
  await expect(promoterPage.getByText("We would love to play.")).toBeVisible();
  await expect(promoterPage.getByRole("button", {
    name: /accept invitation/i,
  })).toHaveCount(0);
  await promoterPage.getByRole("button", { name: "Invite Test band" }).click();
  await expect(promoterPage.getByText("Application invited"))
    .toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Accept invitation for Opening act" }).click();
  await expect(page.getByText("Confirmed booking · Fixed fee £50.00"))
    .toBeVisible();
  await expect(page.getByRole("button", {
    name: /accept invitation|decline invitation/i,
  })).toHaveCount(0);

  await promoterPage.reload();
  await promoterPage.getByRole("button", { name: "Review applications" }).click();
  await expect(promoterPage.getByText("Confirmed booking · Fixed fee £50.00"))
    .toBeVisible();
  await promoterPage.close();
});

test("separate accounts submit reciprocal reviews and update public reputation", async ({ page }) => {
  const reviews: Array<{
    id: string;
    booking_id: string | null;
    event_id: string;
    reviewer_id: string;
    reviewee_id: string;
    reliability: number;
    communication: number;
    professionalism: number;
    payment_reliability: number;
    organisation: number;
    fairness: number;
    feedback: string;
    created_at: string;
  }> = [];
  const venueId = sampleProfiles[2].id;
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string;
      variables?: {
        profileId?: string;
        reviewerId?: string;
        args?: Record<string, unknown>;
      };
    };
    const token = route.request().headers().authorization;
    if (token && token !== "Bearer band-token" &&
      token !== "Bearer promoter-token" && token !== "Bearer venue-token") {
      throw new Error("Review workflow must use a signed-in participant.");
    }
    const reviewerId = token === "Bearer venue-token" ? venueId :
      token === "Bearer promoter-token" ? "promoter" : "band";
    if (body.query.includes("BookingEvents")) {
      await route.fulfill({ json: { data: { events: [{
        id: "event", promoter_id: "promoter", title: "Past night", description: "Live",
        starts_at: "2000-01-01T19:00:00Z", location: "London", ticket_price_pence: 0,
        capacity: 100, status: "completed", cancelled_at: null, status_before_cancellation: null, performance_slots: [],
        accepted_event_venues: [{ venue_id: venueId }],
      }] } } });
    } else if (body.query.includes("BookingApplications")) {
      await route.fulfill({ json: { data: { gig_applications: [] } } });
    } else if (body.query.includes("ConfirmedBookings")) {
      await route.fulfill({ json: { data: { confirmed_bookings: [{
        id: "booking", application_id: "application", event_id: "event", event_title: "Past night",
        slot_id: "slot", slot_title: "Opening", promoter_id: "promoter", band_id: "band",
        band_name: "Test band", starts_at: "2000-01-01T19:00:00Z",
        financial_terms: { type: "no_guarantee" }, confirmed_at: "2000-01-01T10:00:00Z",
        status: "confirmed", cancelled_venue_id: null,
        event: { accepted_event_venues: [{ venue_id: venueId }] },
      }] } } });
    } else if (body.query.includes("SubmittedReviews")) {
      await route.fulfill({ json: { data: { reviews: reviews.filter((review) =>
        review.reviewer_id === body.variables?.reviewerId) } } });
    } else if (body.query.includes("ProfileReviews")) {
      await route.fulfill({ json: { data: { reviews: reviews.filter((review) =>
        review.reviewee_id === body.variables?.profileId) } } });
    } else if (body.query.includes("ReviewReputation")) {
      const received = reviews.filter((review) =>
        review.reviewee_id === body.variables?.profileId);
      await route.fulfill({ json: { data: { review_reputation: received.length === 0 ? [] : [{
        profile_id: body.variables?.profileId,
        review_count: received.length,
        average: 5,
      }] } } });
    } else if (body.query.includes("CompletedEventHistory")) {
      await route.fulfill({ json: { data: { completed_event_history: [{
        profile_id: body.variables?.profileId,
        event_id: "event",
        title: "Past night",
        starts_at: "2000-01-01T19:00:00Z",
      }] } } });
    } else if (body.query.includes("mutation submit_review")) {
      const args = body.variables?.args;
      if (args?.requested_booking_id !== "booking" ||
        typeof args.requested_reviewee_id !== "string") {
        throw new Error("Review was not linked to the confirmed booking.");
      }
      const id = `review-${reviews.length + 1}`;
      reviews.push({
        id,
        booking_id: "booking",
        event_id: "event",
        reviewer_id: reviewerId,
        reviewee_id: args.requested_reviewee_id,
        reliability: Number(args.rating_reliability),
        communication: Number(args.rating_communication),
        professionalism: Number(args.rating_professionalism),
        payment_reliability: Number(args.rating_payment_reliability),
        organisation: Number(args.rating_organisation),
        fairness: Number(args.rating_fairness),
        feedback: String(args.written_feedback),
        created_at: `2020-01-0${reviews.length + 2}T10:00:00Z`,
      });
      await route.fulfill({ json: { data: { submit_review: [{ id }] } } });
    } else if (body.query.includes("mutation submit_venue_review")) {
      const args = body.variables?.args;
      if (args?.requested_event_id !== "event" ||
        typeof args.requested_reviewee_id !== "string") {
        throw new Error("Review was not linked to the accepted venue event.");
      }
      const id = `review-${reviews.length + 1}`;
      reviews.push({
        id,
        booking_id: null,
        event_id: "event",
        reviewer_id: reviewerId,
        reviewee_id: args.requested_reviewee_id,
        reliability: Number(args.rating_reliability),
        communication: Number(args.rating_communication),
        professionalism: Number(args.rating_professionalism),
        payment_reliability: Number(args.rating_payment_reliability),
        organisation: Number(args.rating_organisation),
        fairness: Number(args.rating_fairness),
        feedback: String(args.written_feedback),
        created_at: `2020-01-0${reviews.length + 2}T10:00:00Z`,
      });
      await route.fulfill({ json: { data: { submit_venue_review: [{ id }] } } });
    } else {
      await route.fulfill({ status: 500, json: { errors: [{ message: "Unexpected request" }] } });
    }
  });
  async function submitReview(target: string, feedback: string) {
    const form = page.getByRole("form", { name: `Review ${target}` });
    for (const label of ["Reliability", "Communication", "Professionalism",
      "Payment reliability", "Organisation", "Fairness"]) {
      await form.getByLabel(label, { exact: true }).selectOption("5");
    }
    await form.getByLabel("Written feedback").fill(feedback);
    await form.getByRole("button", { name: /submit review/i }).click();
    await expect(page.getByText("Review submitted.")).toBeVisible();
    await expect(form).toHaveCount(0);
  }
  await page.goto("/e2e/shared-events-preview.html?writes=band");
  await page.getByRole("button", { name: "Manage reviews" }).click();
  await submitReview("promoter", "Great promoter");
  await submitReview("The Lantern Room", "Great venue");

  await page.goto("/e2e/shared-events-preview.html?writes=promoter");
  await page.getByRole("button", { name: "Manage reviews" }).click();
  await submitReview("Test band", "Great band");
  await submitReview("The Lantern Room", "Well organised venue");

  await page.goto("/e2e/shared-events-preview.html?writes=venue");
  await page.getByRole("button", { name: "Manage reviews" }).click();
  await submitReview("Test band", "Professional band");
  await submitReview("promoter", "Fair promoter");

  await page.goto("/e2e/shared-events-preview.html?profile=band");
  await expect(page.getByText("5.0 from 2 reviews")).toBeVisible();
  await expect(page.getByText("Great band")).toBeVisible();
  await expect(page.getByText("Professional band")).toBeVisible();
  await expect(page.getByRole("region", { name: "Completed event history" }))
    .toContainText("Past night");

  await page.goto("/e2e/shared-events-preview.html?dashboard=band");
  await expect(page.getByText("5.0 from 2 reviews")).toBeVisible();
  await expect(page.getByText("Great band")).toBeVisible();
  await expect(page.getByText("Professional band")).toBeVisible();
});

test("guests reserve a shared ticket type without payment", async ({ page }) => {
  let reserved = false;
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string; variables?: { args?: { requested_reservation_id?: string } };
    };
    expect(route.request().headers().authorization).toBeUndefined();
    if (body.query.includes("BookingEvents")) {
      await route.fulfill({ json: { data: { events: [{
        id: "event", promoter_id: "promoter", title: "Future show", description: "Live",
        starts_at: "2100-01-01T19:00:00Z", location: "London", ticket_price_pence: 0,
        capacity: 100, status: "open", cancelled_at: null, status_before_cancellation: null, performance_slots: [], accepted_event_venues: [],
      }] } } });
    } else if (body.query.includes("TicketInventory")) {
      await route.fulfill({ json: { data: {
        ticket_types: [{ id: "type", event_id: "event", name: "General", description: "",
          price_pence: 1200, quantity: 50 }],
        ticket_availability: [{ ticket_type_id: "type", event_id: "event",
          reserved_quantity: reserved ? 2 : 0, remaining: reserved ? 48 : 50 }],
      } } });
    } else if (body.query.includes("reserve_tickets")) {
      reserved = true;
      await route.fulfill({ json: { data: { reserve_tickets: [{
        id: body.variables?.args?.requested_reservation_id,
      }] } } });
    } else {
      await route.fulfill({ status: 500, json: { errors: [{ message: "Unexpected request" }] } });
    }
  });
  await page.goto("/e2e/shared-events-preview.html?writes=guest&tickets=true");
  await page.getByRole("button", { name: "View tickets" }).click();
  const form = page.getByRole("form", { name: "Reserve General" });
  await form.getByLabel("Name", { exact: true }).fill("Alice");
  await form.getByLabel("Email", { exact: true }).fill("alice@example.test");
  await form.getByLabel("Number of tickets").fill("2");
  await form.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(page.getByText(/reservation recorded.*no payment/i)).toBeVisible();
  await expect(page.getByText(/48 remaining/)).toBeVisible();
});

test("guests recover an uncertain shared reservation after a reload", async ({ page }) => {
  const requests: Record<string, unknown>[] = [];
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string; variables?: { args?: Record<string, unknown> };
    };
    if (body.query.includes("BookingEvents")) {
      await route.fulfill({ json: { data: { events: [{
        id: "event", promoter_id: "promoter", title: "Future show", description: "Live",
        starts_at: "2100-01-01T19:00:00Z", location: "London", ticket_price_pence: 0,
        capacity: 100, status: "open", cancelled_at: null, status_before_cancellation: null, performance_slots: [], accepted_event_venues: [],
      }] } } });
    } else if (body.query.includes("TicketInventory")) {
      await route.fulfill({ json: { data: {
        ticket_types: [{ id: "type", event_id: "event", name: "General", description: "",
          price_pence: 1200, quantity: 50 }],
        ticket_availability: [{ ticket_type_id: "type", event_id: "event", reserved_quantity: 2, remaining: 48 }],
      } } });
    } else if (body.query.includes("reserve_tickets")) {
      requests.push(body.variables?.args ?? {});
      if (requests.length === 1) {
        await route.fulfill({ status: 503, json: { errors: [{ message: "Response lost" }] } });
      } else {
        await route.fulfill({ json: { data: { reserve_tickets: [{ id: requests[0].requested_reservation_id }] } } });
      }
    } else {
      await route.fulfill({ status: 500, json: { errors: [{ message: "Unexpected request" }] } });
    }
  });
  await page.goto("/e2e/shared-events-preview.html?writes=guest&tickets=true");
  await page.getByRole("button", { name: "View tickets" }).click();
  const form = page.getByRole("form", { name: "Reserve General" });
  await form.getByLabel("Name", { exact: true }).fill("Alice");
  await form.getByLabel("Email", { exact: true }).fill("alice@example.test");
  await form.getByLabel("Number of tickets").fill("2");
  await form.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(page.getByRole("alert")).toContainText("may have succeeded");
  expect(await page.evaluate(() => Object.values(sessionStorage))).toEqual([requests[0].requested_reservation_id]);
  const stored = await page.evaluate(() => JSON.stringify(sessionStorage));
  expect(stored).not.toMatch(/Alice|alice@example\.test|__shared-test-graphql/);
  await page.reload();
  await page.getByRole("button", { name: "View tickets" }).click();
  const recovery = page.getByRole("form", { name: "Recover reservation" });
  await expect(recovery).toContainText(String(requests[0].requested_reservation_id));
  await recovery.getByLabel("Ticket type").selectOption("type");
  await recovery.getByLabel("Name", { exact: true }).fill("Alice");
  await recovery.getByLabel("Email", { exact: true }).fill("alice@example.test");
  await recovery.getByLabel("Number of tickets").fill("2");
  await recovery.getByRole("button", { name: "Retry reservation" }).click();
  await expect(page.getByText(/reservation recorded.*no payment/i)).toBeVisible();
  expect(requests[1]).toEqual(requests[0]);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test("a promoter creates a shared ticket type and a separate guest reserves it", async ({
  browser,
}) => {
  const eventId = "11111111-1111-4111-8111-111111111111";
  const ticketState: {
    type?: { id: string; name: string; description: string; price_pence: number; quantity: number };
    reservation?: { id: string; quantity: number; attendee_name: string; attendee_email: string };
  } = {};
  const event = {
    id: eventId, promoter_id: "promoter", title: "Shared ticket night",
    description: "Independent music", starts_at: "2100-07-14T18:00:00Z",
    location: "Camden", ticket_price_pence: 0, capacity: 2, status: "open", cancelled_at: null, status_before_cancellation: null,
    performance_slots: [], accepted_event_venues: [],
  };
  const promoterContext = await browser.newContext();
  const promoterPage = await promoterContext.newPage();
  const guestContext = await browser.newContext();
  const guestPage = await guestContext.newPage();

  async function routeTicketing(page: typeof promoterPage) {
    await page.route("**/__shared-test-graphql", async (route) => {
      const body = route.request().postDataJSON() as {
        query: string; variables?: { args?: Record<string, unknown> };
      };
      if (body.query.includes("TicketInventory")) {
        const quantity = ticketState.type?.quantity ?? 0;
        const reserved = ticketState.reservation?.quantity ?? 0;
        await route.fulfill({ json: { data: {
          ticket_types: ticketState.type ? [{
            ...ticketState.type, event_id: eventId,
          }] : [],
          ticket_availability: ticketState.type ? [{
            ticket_type_id: ticketState.type.id, event_id: eventId, reserved_quantity: reserved,
            remaining: Math.max(0, Math.min(quantity - reserved, event.capacity - reserved)),
          }] : [],
        } } });
      } else if (body.query.includes("TicketingGrants")) {
        await route.fulfill({ json: { data: { ticketing_grants: [] } } });
      } else if (body.query.includes("TicketReservations")) {
        await route.fulfill({ json: { data: { ticket_reservations: ticketState.reservation
          ? [{ ...ticketState.reservation, event_id: eventId, ticket_type_id: ticketState.type?.id ?? "",
            unit_price_pence: ticketState.type?.price_pence ?? 0,
            total_pence: ticketState.reservation.quantity * (ticketState.type?.price_pence ?? 0),
            created_at: "2100-01-01T10:00:00Z" }] : [] } } });
      } else if (body.query.includes("mutation create_ticket_type")) {
        const args = body.variables?.args;
        if (!args || typeof args.requested_type_id !== "string" ||
          typeof args.ticket_name !== "string" || typeof args.ticket_description !== "string" ||
          typeof args.ticket_price !== "number" || typeof args.ticket_quantity !== "number") {
          throw new Error("Ticket type arguments were incomplete.");
        }
        ticketState.type = {
          id: args.requested_type_id, name: args.ticket_name, description: args.ticket_description,
          price_pence: args.ticket_price, quantity: args.ticket_quantity,
        };
        await route.fulfill({ json: { data: { create_ticket_type: [{ id: ticketState.type.id }] } } });
      } else if (body.query.includes("mutation reserve_tickets")) {
        const args = body.variables?.args;
        if (!args || typeof args.requested_reservation_id !== "string" ||
          typeof args.requested_quantity !== "number" || !ticketState.type ||
          args.requested_type_id !== ticketState.type.id ||
          args.requested_quantity > ticketState.type.quantity ||
          args.requested_quantity > event.capacity) {
          await route.fulfill({ json: { errors: [{ message: "Not enough tickets remain." }] } });
        } else {
          ticketState.reservation = {
            id: args.requested_reservation_id, quantity: args.requested_quantity,
            attendee_name: String(args.requested_name), attendee_email: String(args.requested_email),
          };
          await route.fulfill({ json: { data: { reserve_tickets: [{ id: ticketState.reservation.id }] } } });
        }
      } else if (body.query.includes("ConfirmedBookings")) {
        await route.fulfill({ json: { data: { confirmed_bookings: [] } } });
      } else if (body.query.includes("BookingApplications")) {
        await route.fulfill({ json: { data: { gig_applications: [] } } });
      } else {
        await route.fulfill({ json: { data: { events: [event] } } });
      }
    });
  }

  await routeTicketing(promoterPage);
  await routeTicketing(guestPage);
  await promoterPage.goto("/e2e/shared-events-preview.html?writes=promoter&tickets=true");
  await promoterPage.getByRole("button", { name: "View tickets" }).click();
  const creation = promoterPage.getByRole("form", { name: "Create ticket type" });
  await creation.getByLabel("Ticket name").fill("Early entry");
  await creation.getByLabel("Ticket description").fill("Doors open early");
  await creation.getByLabel("Price (£)").fill("8.50");
  await creation.getByLabel("Quantity available").fill("2");
  await creation.getByRole("button", { name: "Create ticket type" }).click();
  await expect(promoterPage.getByText("Ticket type created.")).toBeVisible();
  await expect(promoterPage.getByText("Doors open early")).toBeVisible();

  await guestPage.goto("/e2e/shared-events-preview.html?writes=guest&tickets=true");
  await guestPage.getByRole("button", { name: "View tickets" }).click();
  await expect(guestPage.getByRole("region", { name: "Tickets for Shared ticket night" }))
    .toContainText("Doors open early");
  const reservation = guestPage.getByRole("form", { name: "Reserve Early entry" });
  await reservation.getByLabel("Name").fill("Guest");
  await reservation.getByLabel("Email").fill("guest@example.test");
  await reservation.getByLabel("Number of tickets").fill("2");
  await reservation.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(guestPage.getByText(/reservation recorded.*no payment/i)).toBeVisible();
  await expect(guestPage.getByText("Sold out")).toBeVisible();

  await promoterPage.reload();
  await promoterPage.getByRole("button", { name: "View tickets" }).click();
  await expect(promoterPage.getByText(/Guest.*guest@example.test.*2 tickets/)).toBeVisible();
  await guestContext.close();
  await promoterContext.close();
});

test("experimental publishing writes to the shared backend", async ({ page }) => {
  let published = false;
  let eventId = "";
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string;
      variables?: { args: { requested_event_id: string } };
    };
    if (body.query.includes("mutation publish_event")) {
      published = true;
      eventId = body.variables?.args.requested_event_id ?? "";
      await route.fulfill({
        json: { data: { publish_event: [{
          id: eventId,
        }] } },
      });
      return;
    }
    await route.fulfill({
      json: { data: { events: published ? [{
        id: eventId,
        promoter_id: "promoter",
        title: "Shared soul night",
        description: "Independent music",
        starts_at: "2027-07-14T18:00:00Z",
        location: "Camden",
        ticket_price_pence: 1200,
        capacity: 100,
        status: "open", cancelled_at: null, status_before_cancellation: null,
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
      }] : [] } },
    });
  });
  await page.goto("/e2e/shared-events-preview.html?writes=true");
  await expect(page.getByText("No events published yet.")).toBeVisible();
  await page.getByRole("button", { name: "Create event" }).click();
  await page.getByLabel("Event title").fill("Shared soul night");
  await page.getByLabel("Description", { exact: true }).fill("Independent music");
  await page.getByLabel("Date and time").fill("2027-07-14T19:00");
  await page.getByLabel("Location", { exact: true }).fill("Camden");
  await page.getByLabel("Ticket price (£)").fill("12");
  await page.getByLabel("Capacity").fill("100");
  await page.getByLabel("Slot title").fill("Opening act");
  await page.getByLabel("Genre", { exact: true }).fill("Soul");
  await page.getByLabel("Slot start time").fill("19:30");
  await page.getByLabel("Slot duration (minutes)").fill("45");
  await page.getByLabel("Fixed fee (£)").fill("50");
  await page.getByRole("button", { name: "Publish event" }).click();
  await expect(page.getByText("Event published.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Shared soul night" }))
    .toBeVisible();
});

test("bands apply for a shared gig through the experimental backend", async ({ page }) => {
  let applicationId = "";
  let invited = false;
  let declined = false;
  const eventId = "11111111-1111-4111-8111-111111111111";
  const slotId = "22222222-2222-4222-8222-222222222222";
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string;
      variables?: { args: { application_id: string } };
    };
    if (body.query.includes("mutation apply_to_slot")) {
      applicationId = body.variables?.args.application_id ?? "";
      await route.fulfill({ json: { data: {
        apply_to_slot: [{ id: applicationId }],
      } } });
      return;
    }
    if (body.query.includes("mutation respond_to_invitation")) {
      declined = true;
      await route.fulfill({ json: { data: {
        respond_to_invitation: [{ id: applicationId }],
      } } });
      return;
    }
    if (body.query.includes("BookingApplications")) {
      await route.fulfill({ json: { data: {
        gig_applications: applicationId ? [{
          id: applicationId,
          event_id: eventId,
          slot_id: slotId,
          band_id: "band",
          band_name: "Test band",
          message: "",
          status: declined ? "declined" : invited ? "invited" : "pending",
          created_at: "2027-01-01T10:00:00Z",
          invited_at: invited ? "2027-01-02T10:00:00Z" : null,
          responded_at: declined ? "2027-01-03T10:00:00Z" : null, status_before_cancellation: null,
          confirmed_bookings: [],
        }] : [],
      } } });
      return;
    }
    await route.fulfill({ json: { data: { events: [{
      id: eventId,
      promoter_id: "promoter",
      title: "Shared soul night",
      description: "Independent music",
      starts_at: "2027-07-14T18:00:00Z",
      location: "Camden",
      ticket_price_pence: 1200,
      capacity: 100,
      status: "open", cancelled_at: null, status_before_cancellation: null,
      performance_slots: [{
        id: slotId,
        title: "Opening act",
        genre: "Soul",
        start_time: "19:30:00",
        duration_minutes: 45,
        financial_terms: { type: "fixed_fee", amountPence: 5000 },
        status: "available",
      }],
      accepted_event_venues: [],
    }] } } });
  });
  await page.goto("/e2e/shared-events-preview.html?writes=band");
  await page.getByRole("button", { name: "Apply for Opening act" }).click({
    timeout: 5000,
  });
  await expect(page.getByText("Application sent for Opening act.")).toBeVisible();
  await expect(page.getByText("Application pending")).toBeVisible();
  await expect(page.getByRole("button", { name: "Apply for Opening act" }))
    .toHaveCount(0);
  invited = true;
  await page.reload();
  await page.getByRole("button", { name: "Decline invitation for Opening act" }).click();
  await expect(page.getByText("Invitation declined.")).toBeVisible();
  await expect(page.getByText("Application declined")).toBeVisible();
});

test("promoters request a venue through the experimental backend", async ({ page }) => {
  let requestId = "";
  const eventId = "11111111-1111-4111-8111-111111111111";
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as {
      query: string;
      variables?: { args: { request_id: string } };
    };
    if (body.query.includes("mutation request_venue")) {
      requestId = body.variables?.args.request_id ?? "";
      await route.fulfill({ json: { data: { request_venue: [{ id: requestId }] } } });
      return;
    }
    if (body.query.includes("VenueRequests")) {
      await route.fulfill({ json: { data: { venue_booking_requests: requestId ? [{
        id: requestId,
        event_id: eventId,
        event_title: "Shared soul night",
        venue_id: "venue-lantern-room",
        promoter_name: "Test promoter",
        status: "pending",
        requested_at: "2027-01-01T10:00:00Z",
        responded_at: null, status_before_cancellation: null,
        event: { promoter_id: "promoter" },
      }] : [] } } });
      return;
    }
    if (body.query.includes("VenueAvailabilities")) {
      await route.fulfill({ json: { data: { venue_availability: [] } } });
      return;
    }
    await route.fulfill({ json: { data: { events: [{
      id: eventId,
      promoter_id: "promoter",
      title: "Shared soul night",
      description: "Independent music",
      starts_at: "2027-07-14T18:00:00Z",
      location: "Camden",
      ticket_price_pence: 1200,
      capacity: 100,
      status: "open", cancelled_at: null, status_before_cancellation: null,
      performance_slots: [{
        id: "22222222-2222-4222-8222-222222222222",
        title: "Opening act",
        genre: "Soul",
        start_time: "19:30:00",
        duration_minutes: 45,
        financial_terms: { type: "no_guarantee" },
        status: "available",
      }],
      accepted_event_venues: [],
    }] } } });
  });
  await page.goto("/e2e/shared-events-preview.html?writes=promoter");
  await expect(page.getByRole("heading", { name: "Shared soul night" })).toBeVisible();
  await page.getByRole("button", { name: "Manage venue bookings" }).click();
  await page.getByLabel("Venue for Shared soul night").selectOption("venue-lantern-room", {
    timeout: 5000,
  });
  await page.getByRole("button", { name: "Request venue for Shared soul night" }).click();
  await expect(page.getByText("Venue request pending with The Lantern Room.")).toBeVisible();
});

test("shared dashboards read account activity from the backend", async ({ page }) => {
  await page.route("**/__shared-test-graphql", async (route) => {
    const body = route.request().postDataJSON() as { query: string };
    const data = body.query.includes("BookingEvents") ? { events: [{
      id: "11111111-1111-4111-8111-111111111111",
      promoter_id: "promoter", title: "Shared soul night", description: "Live",
      starts_at: "2027-07-14T18:00:00Z", location: "Camden",
      ticket_price_pence: 1200, capacity: 100, status: "open", cancelled_at: null, status_before_cancellation: null,
      performance_slots: [{
        id: "22222222-2222-4222-8222-222222222222", title: "Opening act",
        genre: "Soul", start_time: "19:30:00", duration_minutes: 45,
        financial_terms: { type: "no_guarantee" }, status: "available",
      }], accepted_event_venues: [],
    }] } : body.query.includes("BookingApplications") ? { gig_applications: [{
      id: "33333333-3333-4333-8333-333333333333",
      event_id: "11111111-1111-4111-8111-111111111111",
      slot_id: "22222222-2222-4222-8222-222222222222",
      band_id: "band", band_name: "Test band", message: "", status: "pending",
      created_at: "2027-01-01T10:00:00Z", invited_at: null, responded_at: null,
      status_before_cancellation: null,
      confirmed_bookings: [],
    }] } : body.query.includes("ReviewReputation") ? { review_reputation: [] }
      : body.query.includes("ProfileReviews") ? { reviews: [] }
        : { confirmed_bookings: [] };
    await route.fulfill({ json: { data } });
  });
  await page.goto("/e2e/shared-events-preview.html?dashboard=band");
  const dashboard = page.getByRole("region", { name: "band shared dashboard" });
  await expect(dashboard).toBeVisible();
  await expect(page.getByRole("region", { name: "Available gigs" }))
    .toContainText("Shared soul night");
  await expect(page.getByText("Application pending")).toBeVisible();
  await expect(page.getByText("Not yet reviewed")).toBeVisible();
});

test("separate band, promoter and venue dashboards show Hasura activity", async ({ browser }) => {
  const eventId = "11111111-1111-4111-8111-111111111111";
  const slotId = "22222222-2222-4222-8222-222222222222";
  const event = {
    id: eventId,
    promoter_id: "promoter",
    title: "Dashboard shared night",
    description: "Independent live music",
    starts_at: "2100-07-14T19:00:00Z",
    location: "Camden",
    ticket_price_pence: 1200,
    capacity: 100,
    status: "open", cancelled_at: null, status_before_cancellation: null,
    performance_slots: [{
      id: slotId,
      title: "Opening act",
      genre: "Soul",
      start_time: "19:30:00",
      duration_minutes: 45,
      financial_terms: { type: "no_guarantee" },
      status: "available",
    }],
    accepted_event_venues: [{ venue_id: "venue" }],
  };
  const application = {
    id: "33333333-3333-4333-8333-333333333333",
    event_id: eventId,
    slot_id: slotId,
    band_id: "band",
    band_name: "Dashboard band",
    message: "We would love to play.",
    status: "invited",
    created_at: "2100-01-01T10:00:00Z",
    invited_at: "2100-01-02T10:00:00Z",
    responded_at: null, status_before_cancellation: null,
    confirmed_bookings: [],
  };
  const request = {
    id: "44444444-4444-4444-8444-444444444444",
    event_id: eventId,
    event_title: event.title,
    venue_id: "venue",
    promoter_name: "Dashboard promoter",
    status: "accepted",
    requested_at: "2100-01-01T10:00:00Z",
    responded_at: "2100-01-02T10:00:00Z", status_before_cancellation: null,
    event: { promoter_id: "promoter" },
  };
  let dashboardUpdated = false;

  for (const accountType of ["band", "promoter", "venue"] as const) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.route("**/__shared-test-graphql", async (route) => {
      const body = route.request().postDataJSON() as { query: string };
      expect(route.request().headers().authorization).toBe(`Bearer ${accountType}-token`);
      let data: Record<string, unknown> = {};
      if (body.query.includes("BookingEvents")) data = { events: [{
        ...event,
        title: dashboardUpdated ? "Updated dashboard shared night" : event.title,
      }] };
      else if (body.query.includes("BookingApplications")) {
        data = { gig_applications: accountType === "venue" ? [] : [application] };
      } else if (body.query.includes("ConfirmedBookings")) data = { confirmed_bookings: [] };
      else if (body.query.includes("VenueRequests")) data = {
        venue_booking_requests: accountType === "band" ? [] : [request],
      };
      else if (body.query.includes("VenueAvailability")) data = {
        venue_availability_by_pk: {
          venue_id: "venue", calendar_enabled: true, available_dates: ["2100-07-14"],
        },
      };
      else if (body.query.includes("TicketInventory")) data = {
        ticket_types: [{
          id: "ticket", event_id: eventId, name: "Advance", description: "",
          price_pence: 1200, quantity: 50,
        }],
        ticket_availability: [{
          ticket_type_id: "ticket", event_id: eventId,
          reserved_quantity: dashboardUpdated ? 4 : 3,
          remaining: dashboardUpdated ? 46 : 47,
        }],
      };
      else if (body.query.includes("ReviewReputation")) data = {
        review_reputation: [{ profile_id: accountType, review_count: 1, average: 4.5 }],
      };
      else if (body.query.includes("ProfileReviews")) data = { reviews: [] };
      else throw new Error("Unexpected shared dashboard query.");
      await route.fulfill({ json: { data } });
    });

    await page.goto(`/e2e/shared-events-preview.html?dashboard=${accountType}`);
    const dashboard = page.getByRole("region", { name: `${accountType} shared dashboard` });
    await expect(dashboard).toBeVisible();
    await expect(dashboard).toContainText("Dashboard shared night");
    if (accountType === "band") {
      await expect(dashboard).toContainText("Invitation received");
    } else if (accountType === "promoter") {
      await expect(dashboard).toContainText("Advance");
      await expect(dashboard).toContainText("3 reserved");
      await expect(dashboard).toContainText("Venue confirmed");
      dashboardUpdated = true;
      await page.getByRole("button", { name: "Refresh dashboard" }).click();
      await expect(dashboard).toContainText("Updated dashboard shared night");
      await expect(dashboard).toContainText("4 reserved");
    } else {
      await expect(dashboard).toContainText("Accepted");
      await expect(dashboard).toContainText("2100-07-14");
    }
    await context.close();
  }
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
    await page.getByLabel("Description", { exact: true }).fill("Live music");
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
    percentageBasis?: "gross" | "net";
    guaranteedMinimum?: string;
    capacity?: string;
    startsAt?: string;
  },
): Promise<void> {
  await page.getByRole("link", { name: "Events" }).click();
  await page.getByRole("button", { name: "Create event" }).click();
  await page.getByLabel("Event title").fill(options.title);
  await page.getByLabel("Description", { exact: true }).fill("A live music night.");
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
    await page.getByLabel("Percentage basis")
      .selectOption(options.percentageBasis ?? "gross");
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

test("profile discovery works with a keyboard on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await page.getByRole("link", { name: /The Night Owls/ }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "The Night Owls" })).toBeVisible();
  await page.getByRole("link", { name: "Back to profiles" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: /North Star Sessions/ })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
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

test("a signed-in band can complete its profile and see it after reloading", async ({ page }) => {
  await page.goto("/");
  await registerAccount(page, { username: "Editor Band", email: "editor@example.test", accountType: "band" });
  await signIn(page, "editor@example.test");
  await page.getByRole("link", { name: "Edit profile" }).click();
  await page.getByLabel("Location").fill("Hackney");
  await page.getByLabel("Description", { exact: true }).fill("Independent band");
  await page.getByLabel("Genre").fill("Soul");
  await page.getByLabel("Social links").fill("Social | https://example.test/social");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByRole("heading", { name: "Editor Band" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Independent band")).toBeVisible();
  await expect(page.getByRole("link", { name: "Social" })).toHaveAttribute("href", "https://example.test/social");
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
  await page.getByLabel("Description", { exact: true })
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
  await page.getByLabel("Description", { exact: true })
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
    percentageBasis: "gross",
  });
  await expect(page.getByText("30% of gross ticket revenue"))
    .toBeVisible();

  await createEvent(page, {
    title: "Guaranteed Night",
    arrangement: "guaranteed_minimum_plus_percentage",
    guaranteedMinimum: "25",
    revenuePercentage: "40",
    percentageBasis: "gross",
  });
  await expect(page.getByText("£25.00 guarantee + 40% gross"))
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

test("separate promoter and venue accounts book an advertised venue through Hasura", async ({
  page,
  browser,
}) => {
  const state: VenueWorkflowState = { availability: null, requests: [] };
  const venueContext = await browser.newContext();
  const venuePage = await venueContext.newPage();
  await routeVenueWorkflow(page, "promoter", state);
  await routeVenueWorkflow(venuePage, "venue", state);

  await venuePage.goto("/e2e/shared-events-preview.html?writes=venue");
  await venuePage.getByRole("button", { name: "Manage venue bookings" }).click();
  const availabilityCalendar = venuePage.getByLabel("Use an availability calendar");
  await availabilityCalendar.click();
  await expect(venuePage.getByText("Venue availability updated.", { exact: true }))
    .toBeVisible();
  await expect(availabilityCalendar).toBeChecked();
  await venuePage.getByLabel("Available date").fill("2100-07-14");
  await venuePage.getByRole("button", { name: "Add available date" }).click();
  await expect(venuePage.getByText("Venue availability updated.", { exact: true }))
    .toHaveText("Venue availability updated.");
  await venuePage.getByLabel("Available date").fill("2100-07-15");
  await venuePage.getByRole("button", { name: "Add available date" }).click();
  await expect(venuePage.getByText("2100-07-15")).toBeVisible();

  await page.goto("/e2e/shared-events-preview.html?writes=promoter");
  await page.getByRole("button", { name: "Manage venue bookings" }).click();
  await page.getByLabel("Venue for Shared venue night")
    .selectOption(sampleProfiles[2].id);
  await page.getByRole("button", {
    name: "Request venue for Shared venue night",
  }).click();
  await expect(page.getByText("Venue request sent for Shared venue night.", { exact: true }))
    .toHaveText("Venue request sent for Shared venue night.");
  await expect(page.getByText(/Venue request pending/)).toBeVisible();

  await venuePage.reload();
  await venuePage.getByRole("button", { name: "Manage venue bookings" }).click();
  await venuePage.getByRole("button", {
    name: "Accept venue request for Shared venue night",
  }).click();
  await expect(venuePage.getByText("Venue booking confirmed.", { exact: true }))
    .toHaveText("Venue booking confirmed.");
  await expect(venuePage.getByText("Accepted")).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Manage venue bookings" }).click();
  await expect(page.getByText(/Venue booking confirmed with The Lantern Room/))
    .toBeVisible();

  await page.getByLabel("Venue for Second shared venue night")
    .selectOption(sampleProfiles[2].id);
  await page.getByRole("button", {
    name: "Request venue for Second shared venue night",
  }).click();
  await expect(page.getByText("Venue request sent for Second shared venue night.", { exact: true }))
    .toBeVisible();
  await venuePage.reload();
  await venuePage.getByRole("button", { name: "Manage venue bookings" }).click();
  await venuePage.getByRole("button", {
    name: "Reject venue request for Second shared venue night",
  }).click();
  await expect(venuePage.getByText("Venue request rejected.", { exact: true }))
    .toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Manage venue bookings" }).click();
  await expect(page.getByText("Previous venue request rejected.")).toBeVisible();
  await expect(page.getByLabel("Venue for Second shared venue night"))
    .toBeVisible();
  await venueContext.close();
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

test("promoters create local ticket types that guests can reserve after a reload", async ({ page }) => {
  await page.goto("/");
  await registerAccount(page, {
    username: "Ticket Type Promoter",
    email: "types-promoter@example.com",
    accountType: "promoter",
  });
  await signIn(page, "types-promoter@example.com");
  await createEvent(page, {
    title: "Early Bird Night",
    arrangement: "fixed_fee",
    fixedFee: "50",
    capacity: "3",
  });
  const creation = page.getByRole("form", { name: "Create ticket type for Early Bird Night" });
  await creation.getByLabel("Ticket name").fill("Early bird");
  await creation.getByLabel("Price (£)").fill("7");
  await creation.getByLabel("Quantity available").fill("2");
  await creation.getByRole("button", { name: "Create ticket type" }).click();
  await expect(page.getByRole("status")).toContainText("Ticket type created");
  await signOut(page);
  await page.reload();
  const checkout = page.getByRole("form", { name: "Reserve tickets for Early Bird Night" });
  await checkout.getByLabel("Ticket type").selectOption({ label: "Early bird" });
  await checkout.getByLabel("Name").fill("Guest");
  await checkout.getByLabel("Email").fill("guest@example.test");
  await checkout.getByLabel("Number of tickets").fill("2");
  await checkout.getByRole("button", { name: "Reserve tickets" }).click();
  await expect(page.getByRole("status")).toContainText("Reservation total: £14.00");
  await expect(page.getByText("Sold out")).toBeVisible();
  await checkout.getByLabel("Ticket type").selectOption({ label: "General admission" });
  await expect(page.getByText(/1 remaining/)).toBeVisible();
});
