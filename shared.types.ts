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
    }
  | {
      type: "percentage_ticket_revenue";
      percentage: number;
    }
  | {
      type: "door_split";
      bandPercentage: number;
    }
  | {
      type: "guaranteed_minimum_plus_percentage";
      minimumPence: number;
      percentage: number;
    }
  | {
      type: "no_guarantee";
    };

export type PerformanceSlot = {
  id: string;
  title: string;
  genre: string;
  startTime: string;
  durationMinutes: number;
  financialTerms: FinancialTerms;
  status: "available" | "filled" | "cancelled";
};

export type LiveEvent = {
  id: string;
  promoterId: string;
  title: string;
  description: string;
  startsAt: string;
  location: string;
  venueId?: string;
  ticketPricePence: number;
  capacity: number;
  status: "draft" | "open" | "cancelled" | "completed";
  cancelledAt?: string;
  statusBeforeCancellation?: "draft" | "open";
  slots: PerformanceSlot[];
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
  genre?: string;
  date?: string;
};

export type ConfirmedBooking = {
  id: string;
  applicationId: string;
  eventId: string;
  eventTitle: string;
  slotId: string;
  slotTitle: string;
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

export type GigApplication = {
  id: string;
  eventId: string;
  slotId: string;
  bandId: string;
  bandName: string;
  message: string;
  status: "pending" | "invited" | "accepted" | "declined" | "cancelled";
  statusBeforeCancellation?: "pending" | "invited" | "accepted";
  createdAt: string;
  invitedAt?: string;
  respondedAt?: string;
  booking?: ConfirmedBooking;
};

