import type { Profile } from "./shared.types";

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validateCommonProfile(
  profile: Profile,
): string[] {
  const errors: string[] = [];

  if (!profile.name.trim()) {
    errors.push("Add a profile name.");
  }

  if (!profile.location.trim()) {
    errors.push("Add a location.");
  }

  if (!profile.description.trim()) {
    errors.push("Add a profile description.");
  }

  if (!profile.genre.trim()) {
    errors.push("Add a genre.");
  }

  if (!isEmail(profile.contactEmail)) {
    errors.push("Enter a valid contact email.");
  }

  return errors;
}

function validateProfileDetails(
  profile: Profile,
): string[] {
  if (
    profile.accountType === "venue" &&
    (!Number.isFinite(profile.capacity) ||
      profile.capacity <= 0)
  ) {
    return ["Venue capacity must be positive."];
  }

  if (
    profile.accountType === "venue" &&
    !profile.address.trim()
  ) {
    return ["Add a venue street address."];
  }

  if (
    profile.accountType === "promoter" &&
    !profile.typicalEventSizes.trim()
  ) {
    return ["Add typical event sizes."];
  }

  return [];
}

function validateProfile(profile: Profile): string[] {
  return [
    ...validateCommonProfile(profile),
    ...validateProfileDetails(profile),
  ];
}

export { validateProfile };
