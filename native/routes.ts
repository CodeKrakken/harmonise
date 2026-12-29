export type ApplicationView = "all" | "applications" | "invitations";

export type MainRoutes = {
  Dashboard: undefined;
  Profiles: undefined;
  Events: undefined;
  ManageEvents: { eventId?: string; create?: boolean } | undefined;
  Applications: { view: ApplicationView; eventId?: string } | undefined;
  Apply: { eventId: string; slotId: string };
  Bookings: { eventId?: string } | undefined;
  BookingHistory: undefined;
  VenueBookings: undefined;
  Ticketing: { eventId?: string } | undefined;
  Reviews: undefined;
};

export type DashboardDestination = Exclude<keyof MainRoutes, "Dashboard">;
