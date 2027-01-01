export type AccountType =
  | "band"
  | "promoter"
  | "venue";

export type Reputation = {
  average: number;
  reviewCount: number;
};

export type CompletedEvent = {
  id: string;
  name: string;
  date: string;
};

export type SocialLink = {
  label: string;
  url: string;
};

export type MediaLink = {
  label: string;
  url: string;
};

export type ProfileBase = {
  id: string;
  name: string;
  location: string;
  description: string;
  genre: string;
  profileImage: string;
  contactEmail: string;
  contactPhone?: string;
  reputation: Reputation;
  completedEvents: CompletedEvent[];
  additionalInfo: string;
  isBasic?: boolean;
};

export type BandProfile = ProfileBase & {
  accountType: "band";
  website: string;
  socialLinks: SocialLink[];
  mediaLinks: MediaLink[];
  technicalDetails: string;
};

export type PromoterProfile = ProfileBase & {
  accountType: "promoter";
  eventHistory: CompletedEvent[];
  typicalEventSizes: string;
};

export type VenueProfile = ProfileBase & {
  accountType: "venue";
  capacity: number;
  address: string;
  city?: string;
  postcode?: string;
  facilities: string[];
};

export type Profile =
  | BandProfile
  | PromoterProfile
  | VenueProfile;

export type LocalAccount = {
  id: string;
  username: string;
  email: string;
  accountType: AccountType;
};

export type FinancialTerms =
  | {
      type: "fixed_fee";
      amountPence: number;
      basis?: null;
    }
  | {
      type: "percentage_ticket_revenue";
      percentage: number;
      basis: "gross" | "net";
    }
  | {
      type: "door_split";
      bandPercentage: number;
      basis?: "gross" | "net";
    }
  | {
      type: "guaranteed_minimum_plus_percentage";
      minimumPence: number;
      percentage: number;
      basis: "gross" | "net";
    }
  | {
      type: "no_guarantee";
      basis?: null;
    };

export type PerformanceSlot = {
  id: string;
  startTime: string;
  durationMinutes: number;
  financialTerms: FinancialTerms;
  status: "available" | "filled" | "cancelled";
};

export type LocationValidation = {
  city: string;
  postcode: string;
  currencyCode: string;
  currencySymbol: string;
};

export type EventLocation = {
  venueId?: string;
  venueName?: string;
  city: string;
  postcode: string;
  currencyCode?: string;
  currencySymbol?: string;
};

export type LiveEvent = {
  id: string;
  promoterId: string;
  title: string;
  description: string;
  startsAt: string;
  location: string;
  locationDetails?: EventLocation;
  venueId?: string;
  ticketPricePence: number;
  capacity: number;
  status: "draft" | "open" | "cancelled" | "completed";
  cancelledAt?: string;
  statusBeforeCancellation?: "draft" | "open";
  slots: PerformanceSlot[];
};

export type GigDraftData = {
  title: string;
  description: string;
  startsAt: string;
  dateParts: { day: string; month: string; year: string; hour: string; minute: string };
  yearCentury: string;
  location: string;
  locationDetails?: EventLocation;
  price: string;
  capacity: string;
  occurrence: string;
  slots: {
    id: string;
    status: PerformanceSlot["status"];
    startTime: string;
    duration: string;
    arrangement: FinancialTerms["type"];
    fee: string;
    minimum: string;
    percentage: string;
    basis: "" | "gross" | "net";
  }[];
};

export type GigDraft = {
  id: string;
  promoterId: string;
  status: "draft" | "cancelled";
  data: GigDraftData;
  cancelledAt?: string;
};

export type TicketOrder = {
  id: string;
  eventId: string;
  eventTitle: string;
  ticketTypeId?: string;
  ticketTypeName?: string;
  quantity: number;
  unitPricePence: number;
  totalPence: number;
  createdAt: string;
} & (
  | { attendeeName: string; attendeeEmail: string }
  | { attendeeName: null; attendeeEmail: null }
);

export type TicketType = {
  id: string;
  eventId: string;
  name: string;
  description?: string;
  pricePence: number;
  quantity: number;
};

export type VenueAvailability = {
  venueId: string;
  calendarEnabled: boolean;
  availableDates: string[];
};

export type VenueBookingRequest = {
  id: string;
  eventId: string;
  eventTitle: string;
  venueId: string;
  promoterId: string;
  promoterName: string;
  status: "pending" | "accepted" | "rejected" | "cancelled";
  statusBeforeCancellation?: "pending" | "accepted";
  requestedAt: string;
  respondedAt?: string;
};

export type EventFilters = {
  location?: string;
  date?: string;
};

export type ConfirmedBooking = {
  id: string;
  applicationId: string;
  eventId: string;
  eventTitle: string;
  slotId: string;
  promoterId: string;
  bandId: string;
  bandName: string;
  venueId?: string;
  startsAt: string;
  financialTerms: FinancialTerms;
  status: "confirmed" | "cancelled";
  confirmedAt: string;
};

export type ReviewRatings = {
  reliability: number;
  communication: number;
  professionalism: number;
  paymentReliability: number;
  organisation: number;
  fairness: number;
};

export type Review = {
  id: string;
  bookingId?: string;
  eventId: string;
  eventTitle: string;
  reviewerId: string;
  reviewerName: string;
  revieweeId: string;
  ratings: ReviewRatings;
  feedback: string;
  createdAt: string;
};

export type GigInvitation = {
  id: string;
  eventId: string;
  slotId: string;
  offeredTerms: FinancialTerms;
};

export type GigApplication = {
  id: string;
  eventId: string;
  bandId: string;
  bandName: string;
  message: string;
  status: "pending" | "invited" | "accepted" | "declined" | "cancelled";
  statusBeforeCancellation?: "pending" | "invited" | "accepted";
  createdAt: string;
  invitedAt?: string;
  respondedAt?: string;
  invitation?: GigInvitation;
  booking?: ConfirmedBooking;
};

