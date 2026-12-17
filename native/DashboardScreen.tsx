import { useIsFocused } from "@react-navigation/native";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Button,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { formatFinancialTerms, formatLondonEventTime, filterAvailableEvents } from "../shared.functions";
import type {
  AccountType,
  CompletedEvent,
  ConfirmedBooking,
  GigApplication,
  LiveEvent,
  LocalAccount,
  Reputation,
  ReviewRatings,
  VenueAvailability,
  VenueBookingRequest,
} from "../shared.types";
import type { SharedReview } from "../backend/hasura/reviewStore";
import type { createNativeBackend } from "./backend";
import type { DashboardDestination } from "./routes";

type NativeBackend = ReturnType<typeof createNativeBackend>;
type DashboardBackend = Pick<NativeBackend, "dashboard"> & {
  marketplace: Pick<NativeBackend["marketplace"],
    "getEvents" | "getApplications" | "getBookingHistory" | "getVenueRequests" | "getVenueAvailability">;
};
type ReviewData =
  | { status: "loaded"; reputation: Reputation; reviews: SharedReview[] }
  | { status: "error"; message: string };
type TicketData =
  | { eventId: string; status: "loaded"; inventory: Awaited<ReturnType<DashboardBackend["dashboard"]["getTicketInventory"]>> }
  | { eventId: string; status: "error"; message: string };
type DashboardData = {
  events: LiveEvent[];
  applications: GigApplication[];
  bookings: ConfirmedBooking[];
  venueRequests: VenueBookingRequest[];
  availability?: VenueAvailability;
  eventHistory: CompletedEvent[];
  reviews: ReviewData;
  tickets: TicketData[];
};
type DashboardState = { accountId?: string; role?: AccountType; backend?: DashboardBackend } & (
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "loaded"; data: DashboardData }
);
type Props = {
  account: LocalAccount | undefined;
  backend: DashboardBackend;
  refreshVersion?: number;
  onNavigate: (destination: DashboardDestination) => void;
};

const ratingLabels: [keyof ReviewRatings, string][] = [
  ["reliability", "Reliability"],
  ["communication", "Communication"],
  ["professionalism", "Professionalism"],
  ["paymentReliability", "Payment reliability"],
  ["organisation", "Organisation"],
  ["fairness", "Fairness"],
];

function messageFrom(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

function applicationStatus(application: GigApplication): string {
  if (application.status === "accepted") return "Booking confirmed";
  if (application.status === "invited") return "Invitation sent";
  if (application.status === "declined") return "Application declined";
  if (application.status === "cancelled") return "Application cancelled";
  return "Application pending";
}

function DashboardScreen({ account, backend, refreshVersion = 0, onNavigate }: Props) {
  const focused = useIsFocused();
  const [state, setState] = useState<DashboardState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const accountId = account?.id;
  const role = account?.accountType;

  useEffect(() => {
    if (!focused || !accountId || !role) return;
    let active = true;
    setState({ status: "loading", accountId, role, backend });

    const reviewPromise: Promise<ReviewData> = Promise.all([
      backend.dashboard.getReputation(accountId),
      backend.dashboard.getReviews(accountId),
    ]).then(([reputation, reviews]) => ({ status: "loaded" as const, reputation, reviews }))
      .catch((cause: unknown) => ({
        status: "error",
        message: messageFrom(cause, "Could not load reputation."),
      }));

    void (async () => {
      try {
        const [
          events,
          applications,
          bookings,
          venueRequests,
          availability,
          eventHistory,
          reviews,
        ] = await Promise.all([
          backend.marketplace.getEvents(),
          role === "venue" ? Promise.resolve([]) : backend.marketplace.getApplications(),
          role === "venue" ? Promise.resolve([]) : backend.marketplace.getBookingHistory(),
          role === "band" ? Promise.resolve([]) : backend.marketplace.getVenueRequests(),
          role === "venue" ? backend.marketplace.getVenueAvailability(accountId) : Promise.resolve(undefined),
          role === "venue" ? backend.dashboard.getEventHistory(accountId) : Promise.resolve([]),
          reviewPromise,
        ]);
        if (!active) return;

        const tickets: TicketData[] = role === "promoter"
          ? await Promise.all(events
            .filter((event) => event.promoterId === accountId)
            .map(async (event): Promise<TicketData> => {
              try {
                return {
                  eventId: event.id,
                  status: "loaded",
                  inventory: await backend.dashboard.getTicketInventory(event.id),
                };
              } catch (cause) {
                return {
                  eventId: event.id,
                  status: "error",
                  message: messageFrom(cause, "Could not load ticket totals."),
                };
              }
            }))
          : [];

        if (active) {
          setState({
            status: "loaded",
            accountId,
            role,
            backend,
            data: { events, applications, bookings, venueRequests, availability, eventHistory, reviews, tickets },
          });
        }
      } catch (cause) {
        if (active) {
          setState({
            status: "error",
            accountId,
            role,
            backend,
            message: messageFrom(cause, "Could not load your dashboard."),
          });
        }
      } finally {
        if (active) setRefreshing(false);
      }
    })();

    return () => { active = false; };
  }, [focused, accountId, role, backend, attempt, refreshVersion]);

  if (!account || !accountId || !role) {
    return <ActivityIndicator accessibilityLabel="Loading account" />;
  }

  const current = state.accountId === accountId && state.role === role && state.backend === backend;
  const data = current && state.status === "loaded" ? state.data : undefined;
  const retry = () => setAttempt((value) => value + 1);
  const ownedEvents = data?.events.filter((event) => event.promoterId === accountId) ?? [];
  const ownedEventIds = new Set(ownedEvents.map((event) => event.id));
  const availableGigs = role === "band" && data
    ? filterAvailableEvents(data.events, {})
    : [];
  const ownApplications = data?.applications.filter((application) => role === "band"
    ? application.bandId === accountId
    : role === "promoter" && ownedEventIds.has(application.eventId)) ?? [];
  const invitations = ownApplications.filter((application) => application.status === "invited");
  const ownBookings = data?.bookings.filter((booking) => booking.status === "confirmed" &&
    (role === "band" ? booking.bandId === accountId
      : role === "promoter" && booking.promoterId === accountId)) ?? [];
  const ownRequests = data?.venueRequests.filter((request) => role === "venue"
    ? request.venueId === accountId
    : role === "promoter" && request.promoterId === accountId) ?? [];
  const upcomingBandBookings = role === "band" && data
    ? ownBookings.filter((booking) => Date.parse(booking.startsAt) > Date.now() &&
      data.events.some((event) => event.id === booking.eventId && event.status === "open"))
    : [];
  const pastBandBookings = role === "band" && data
    ? ownBookings.filter((booking) => data.events.some((event) => event.id === booking.eventId &&
      event.status === "completed" && Date.parse(event.startsAt) <= Date.now()))
    : [];
  const upcomingVenueEvents = role === "venue" && data
    ? data.events.filter((event) => event.venueId === accountId && event.status === "open" &&
      Date.parse(event.startsAt) > Date.now() &&
      ownRequests.some((request) => request.eventId === event.id && request.status === "accepted"))
    : [];

  return (
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl
          enabled={focused}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            retry();
          }}
        />
      }
    >
      <Text style={styles.title}>{account.username}'s dashboard</Text>
      <Button title="Refresh dashboard" disabled={!focused} onPress={retry} />
      {(!current || state.status === "loading") &&
        <ActivityIndicator accessibilityLabel="Loading dashboard" />}
      {current && state.status === "error" && (
        <View style={styles.section}>
          <Text accessibilityLiveRegion="polite">{state.message}</Text>
          <Button title="Retry dashboard" onPress={retry} />
        </View>
      )}

      {data && role === "band" && (
        <>
          <View style={styles.section} accessibilityLabel="Available gigs">
            <Text style={styles.heading}>Available gigs</Text>
            {availableGigs.length === 0 ? <Text>No available gigs right now.</Text> :
              availableGigs.map((event) => (
                <View style={styles.card} key={event.id}>
                  <Text style={styles.cardTitle}>{event.title}</Text>
                  <Text>{event.location} · {formatLondonEventTime(event.startsAt)}</Text>
                  <Text>{event.slots.filter((slot) => slot.status === "available")
                    .map((slot) => `${slot.title} · ${slot.genre}`).join(", ")}</Text>
                </View>
              ))}
            <Button title="Browse gigs" onPress={() => onNavigate("Events")} />
          </View>
          <View style={styles.section} accessibilityLabel="Your applications">
            <Text style={styles.heading}>Your applications</Text>
            {ownApplications.length === 0 ? <Text>No applications yet.</Text> :
              ownApplications.map((application) => (
                <View style={styles.card} key={application.id}>
                  <Text style={styles.cardTitle}>
                    {data.events.find((event) => event.id === application.eventId)?.title ??
                      application.booking?.eventTitle ?? "Event details unavailable"}
                  </Text>
                  <Text>Application {application.status}</Text>
                </View>
              ))}
            <Button title="Applications and invitations" onPress={() => onNavigate("Applications")} />
          </View>
          <View style={styles.section} accessibilityLabel="Invitations">
            <Text style={styles.heading}>Invitations</Text>
            {invitations.length === 0 ? <Text>No invitations yet.</Text> :
              invitations.map((invitation) => (
                <View style={styles.card} key={invitation.id}>
                  <Text style={styles.cardTitle}>
                    {data.events.find((event) => event.id === invitation.eventId)?.title ??
                      "Event details unavailable"}
                  </Text>
                  <Text>{data.events.find((event) => event.id === invitation.eventId)?.slots
                    .find((slot) => slot.id === invitation.slotId)?.title ?? "Performance slot unavailable"}</Text>
                  <Text>Invitation received</Text>
                </View>
              ))}
            <Button title="View invitations" onPress={() => onNavigate("Applications")} />
          </View>
          <View style={styles.section} accessibilityLabel="Upcoming bookings">
            <Text style={styles.heading}>Upcoming bookings</Text>
            {upcomingBandBookings.length === 0 ? <Text>No upcoming bookings yet.</Text> :
              upcomingBandBookings.map((booking) => (
                <Text key={booking.id}>
                  {booking.eventTitle} · {booking.slotTitle} · {formatLondonEventTime(booking.startsAt)}
                </Text>
              ))}
            <Button title="View bookings" onPress={() => onNavigate("Bookings")} />
          </View>
          <View style={styles.section} accessibilityLabel="Past performances">
            <Text style={styles.heading}>Past performances</Text>
            {pastBandBookings.length === 0 ? <Text>No completed performances yet.</Text> :
              pastBandBookings.map((booking) => (
                <Text key={booking.id}>{booking.eventTitle} · {booking.slotTitle}</Text>
              ))}
            <Button title="View booking history" onPress={() => onNavigate("BookingHistory")} />
          </View>
        </>
      )}

      {data && role === "promoter" && (
        <>
          <View style={styles.section} accessibilityLabel="Your events">
            <Text style={styles.heading}>Your events</Text>
            {ownedEvents.length === 0 ? <Text>No shared events yet.</Text> :
              ownedEvents.map((event) => {
                const eventApplications = ownApplications.filter((application) => application.eventId === event.id);
                const venueRequest = ownRequests.find((request) => request.eventId === event.id &&
                  (request.status === "pending" || request.status === "accepted"));
                const tickets = data.tickets.find((item) => item.eventId === event.id);
                return (
                  <View style={styles.card} key={event.id}>
                    <Text style={styles.cardTitle}>{event.title}</Text>
                    <Text>{event.status} · {formatLondonEventTime(event.startsAt)}</Text>
                    <Text>{eventApplications.length} band {eventApplications.length === 1 ? "application" : "applications"}</Text>
                    <Text>{venueRequest?.status === "pending" ? "Venue request pending" :
                      venueRequest?.status === "accepted" ? "Venue confirmed" : "No active venue request"}</Text>
                    {event.slots.map((slot) => (
                      <Text key={slot.id}>{slot.title} · {slot.genre} · {slot.status}</Text>
                    ))}
                    {eventApplications.map((application) => (
                      <Text key={application.id}>
                        {application.bandName} · {event.slots.find((slot) => slot.id === application.slotId)?.title ??
                          "Performance slot unavailable"} · {applicationStatus(application)}
                      </Text>
                    ))}
                    {tickets?.status === "error" && <>
                      <Text accessibilityLiveRegion="polite">{tickets.message}</Text>
                      <Button title="Retry ticket totals" onPress={retry} />
                    </>}
                    {tickets?.status === "loaded" && (
                      <>
                        <Text>
                          {tickets.inventory.reduce((sum, ticket) => sum + ticket.reservedQuantity, 0)} tickets reserved · no payments collected
                        </Text>
                        {tickets.inventory.length === 0 ? <Text>No ticket types yet.</Text> :
                          tickets.inventory.map((ticket) => (
                            <Text key={ticket.id}>
                              {ticket.name} · {ticket.reservedQuantity} reserved · {ticket.remaining} remaining of {ticket.quantity} · £{(ticket.pricePence / 100).toFixed(2)}
                            </Text>
                          ))}
                      </>
                    )}
                  </View>
                );
              })}
            <Button title="Manage events" onPress={() => onNavigate("ManageEvents")} />
            <Button title="Applications and invitations" onPress={() => onNavigate("Applications")} />
          </View>
          <View style={styles.section} accessibilityLabel="Confirmed bookings">
            <Text style={styles.heading}>Confirmed bookings</Text>
            {ownBookings.length === 0 ? <Text>No confirmed bookings yet.</Text> :
              ownBookings.map((booking) => (
                <Text key={booking.id}>
                  {booking.eventTitle} · {booking.bandName} · {booking.slotTitle} · {formatLondonEventTime(booking.startsAt)}
                </Text>
              ))}
            <Button title="View bookings" onPress={() => onNavigate("Bookings")} />
            <Button title="View booking history" onPress={() => onNavigate("BookingHistory")} />
          </View>
          <View style={styles.section} accessibilityLabel="Venue requests">
            <Text style={styles.heading}>Venue requests</Text>
            {ownRequests.length === 0 ? <Text>No venue requests yet.</Text> :
              ownRequests.map((request) => (
                <View style={styles.card} key={request.id}>
                  <Text style={styles.cardTitle}>{request.eventTitle}</Text>
                  <Text>{request.promoterName} · {request.status}</Text>
                </View>
              ))}
            <Button title="Manage venue bookings" onPress={() => onNavigate("VenueBookings")} />
          </View>
        </>
      )}

      {data && role === "venue" && (
        <>
          <View style={styles.section} accessibilityLabel="Venue availability">
            <Text style={styles.heading}>Availability</Text>
            <Text>{data.availability?.calendarEnabled
              ? "Availability calendar enabled"
              : "Open to requests on any date"}</Text>
            {data.availability?.calendarEnabled && data.availability.availableDates.length === 0
              ? <Text>No dates available.</Text>
              : data.availability?.availableDates.map((date) => <Text key={date}>{date}</Text>)}
            <Button title="Manage availability and requests" onPress={() => onNavigate("VenueBookings")} />
          </View>
          <View style={styles.section} accessibilityLabel="Booking requests">
            <Text style={styles.heading}>Booking requests</Text>
            {ownRequests.length === 0 ? <Text>No venue booking requests yet.</Text> :
              ownRequests.map((request) => (
                <View style={styles.card} key={request.id}>
                  <Text style={styles.cardTitle}>{request.eventTitle}</Text>
                  <Text>From {request.promoterName}</Text>
                  <Text>Request {request.status}</Text>
                </View>
              ))}
          </View>
          <View style={styles.section} accessibilityLabel="Upcoming venue events">
            <Text style={styles.heading}>Upcoming confirmed events</Text>
            {upcomingVenueEvents.length === 0 ? <Text>No upcoming events yet.</Text> :
              upcomingVenueEvents.map((event) => (
                <Text key={event.id}>{event.title} · {formatLondonEventTime(event.startsAt)}</Text>
              ))}
          </View>
          <View style={styles.section} accessibilityLabel="Venue event history">
            <Text style={styles.heading}>Event history</Text>
            {data.eventHistory.length === 0 ? <Text>No completed events yet.</Text> :
              data.eventHistory.map((event) => (
                <Text key={event.id}>{event.name} · {formatLondonEventTime(event.date)}</Text>
              ))}
            <Button title="View booking history" onPress={() => onNavigate("BookingHistory")} />
          </View>
        </>
      )}

      {data && (
        <View style={styles.section} accessibilityLabel="Reputation">
          <Text style={styles.heading}>Reputation</Text>
          {data.reviews.status === "error" ? (
            <>
              <Text accessibilityLiveRegion="polite">{data.reviews.message}</Text>
              <Button title="Retry reputation" onPress={retry} />
            </>
          ) : (
            <>
              <Text>{data.reviews.reputation.reviewCount > 0
                ? `${data.reviews.reputation.average.toFixed(1)} from ${data.reviews.reputation.reviewCount} ${data.reviews.reputation.reviewCount === 1 ? "review" : "reviews"}`
                : "Not yet reviewed"}</Text>
              {data.reviews.reviews.length === 0 ? <Text>No reviews yet.</Text> :
                data.reviews.reviews.map((review) => (
                  <View style={styles.card} key={review.id}>
                    <Text>Reviewed by {review.reviewerId}</Text>
                    <Text>{ratingLabels.map(([key, label]) => `${label}: ${review.ratings[key]}/5`).join(" · ")}</Text>
                    <Text>{review.feedback}</Text>
                  </View>
                ))}
            </>
          )}
          <Button title="View profile" onPress={() => onNavigate("Profiles")} />
          <Button title="Ticketing" onPress={() => onNavigate("Ticketing")} />
          <Button title="Reviews" onPress={() => onNavigate("Reviews")} />
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 24, gap: 16 },
  section: { gap: 8 },
  title: { fontSize: 24, fontWeight: "bold" },
  heading: { fontSize: 20, fontWeight: "bold" },
  card: { padding: 14, gap: 6, borderWidth: 1, borderColor: "#cccccc", borderRadius: 8 },
  cardTitle: { fontSize: 17, fontWeight: "bold" },
});

export { DashboardScreen };
export type { DashboardBackend, DashboardData };
