export type MainRoutes = {
  Dashboard: undefined;
  Profiles: undefined;
  Events: undefined;
  ManageEvents: undefined;
  Applications: undefined;
  Apply: { eventId: string; slotId: string };
  Bookings: undefined;
  BookingHistory: undefined;
  VenueBookings: undefined;
  Ticketing: { eventId?: string } | undefined;
  Reviews: undefined;
};

export type DashboardDestination = Exclude<keyof MainRoutes, "Dashboard">;
