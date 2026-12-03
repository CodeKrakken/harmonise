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
  name: string;
  email: string;
  accountType: AccountType;
};

