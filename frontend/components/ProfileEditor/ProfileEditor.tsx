import { useState } from "react";
import type { FormEvent } from "react";
import { validateProfile } from "../../../shared.functions";
import type { Profile, SocialLink } from "../../../shared.types";
import { safeExternalUrl } from "../safeExternalUrl";

type ProfileEditorProps = {
  profile: Profile;
  onSave: (profile: Profile) => Promise<void>;
  saveDisabled?: boolean;
};

function lines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean);
}

function formatLinks(links: SocialLink[]): string {
  return links.map(({ label, url }) => `${label} | ${url}`).join("\n");
}

function parseLinks(value: string): SocialLink[] | undefined {
  const result: SocialLink[] = [];
  for (const line of lines(value)) {
    const separator = line.indexOf("|");
    const label = line.slice(0, separator).trim();
    const url = line.slice(separator + 1).trim();
    if (separator < 0 || !label || !safeExternalUrl(url)) return undefined;
    result.push({ label, url });
  }
  return result;
}

export function ProfileEditor({ profile, onSave, saveDisabled = false }: ProfileEditorProps) {
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || saveDisabled) return;
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const common = {
      name: field("name"), location: field("location"), description: field("description"),
      genre: field("genre"), profileImage: field("profileImage"), contactEmail: field("contactEmail"),
      contactPhone: field("contactPhone"), additionalInfo: field("additionalInfo"), isBasic: false,
    };
    const issues: string[] = [];
    if (common.profileImage && !safeExternalUrl(common.profileImage)) {
      issues.push("Enter a valid profile image URL.");
    }

    let updated: Profile;
    if (profile.accountType === "band") {
      const website = field("website");
      const socialLinks = parseLinks(field("socialLinks"));
      const mediaLinks = parseLinks(field("mediaLinks"));
      if (website && !safeExternalUrl(website)) issues.push("Enter a valid website URL.");
      if (!socialLinks) issues.push("Enter each social link as a label and an http or https URL.");
      if (!mediaLinks) issues.push("Enter each music and video link as a label and an http or https URL.");
      updated = { ...profile, ...common, website, socialLinks: socialLinks ?? [], mediaLinks: mediaLinks ?? [], technicalDetails: field("technicalDetails") };
    } else if (profile.accountType === "venue") {
      updated = { ...profile, ...common, capacity: Number(field("capacity")), address: field("address"), facilities: lines(field("facilities")) };
      if (updated.capacity > 0 && !Number.isInteger(updated.capacity)) {
        issues.push("Venue capacity must be a whole number.");
      }
    } else {
      updated = { ...profile, ...common, typicalEventSizes: field("typicalEventSizes") };
    }
    const validationErrors = [...validateProfile(updated), ...issues];
    if (validationErrors.length) {
      setErrors(validationErrors);
      return;
    }
    setErrors([]);
    setSaving(true);
    try {
      await onSave(updated);
    } catch (error) {
      setErrors([error instanceof Error ? error.message : "Could not save your profile."]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="auth-form" aria-label="Edit profile" onSubmit={(event) => void submit(event)} noValidate>
      <h1>Edit profile</h1>
      <label>Profile name<input name="name" defaultValue={profile.name} /></label>
      <label>Location<input name="location" defaultValue={profile.location} /></label>
      <label>Description<textarea name="description" defaultValue={profile.description} /></label>
      <label>Genre<input name="genre" defaultValue={profile.genre} /></label>
      <label>Profile image URL<input name="profileImage" defaultValue={profile.profileImage} /></label>
      <label>Contact email<input name="contactEmail" type="email" defaultValue={profile.contactEmail} /></label>
      <label>Contact phone<input name="contactPhone" type="tel" defaultValue={profile.contactPhone ?? ""} /></label>
      <label>Additional information<textarea name="additionalInfo" defaultValue={profile.additionalInfo} /></label>
      {profile.accountType === "band" && <>
        <label>Website<input name="website" defaultValue={profile.website} /></label>
        <p>Enter links one per line as label | URL.</p>
        <label>Social links<textarea name="socialLinks" defaultValue={formatLinks(profile.socialLinks)} /></label>
        <label>Music and video links<textarea name="mediaLinks" defaultValue={formatLinks(profile.mediaLinks)} /></label>
        <label>Technical details<textarea name="technicalDetails" defaultValue={profile.technicalDetails} /></label>
      </>}
      {profile.accountType === "venue" && <>
        <label>Capacity<input name="capacity" type="number" min="1" step="1" defaultValue={profile.capacity || ""} /></label>
        <label>Street address<input name="address" defaultValue={profile.address} /></label>
        <label>Facilities<textarea name="facilities" defaultValue={profile.facilities.join("\n")} /></label>
        <p>Enter one facility per line.</p>
      </>}
      {profile.accountType === "promoter" && <label>Typical event sizes<input name="typicalEventSizes" defaultValue={profile.typicalEventSizes} /></label>}
      {errors.length > 0 && <div role="alert"><ul>{errors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
      <button type="submit" disabled={saving || saveDisabled}>{saving ? "Saving…" : "Save profile"}</button>
    </form>
  );
}
