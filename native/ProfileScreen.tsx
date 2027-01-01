import { Button, colors, themeStyles } from "./theme";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { validateProfile } from "../shared.functions";
import type { LocalAccount, Profile, SocialLink } from "../shared.types";
import type { createNativeBackend } from "./backend";
import { safeUrl } from "./safeUrl";

type ProfileBackend = Pick<ReturnType<typeof createNativeBackend>, "getOwnProfile" | "saveOwnProfile">;
type ProfileContextValue = {
  backend: ProfileBackend; account: LocalAccount | undefined; onProfileChanged?: (profile: Profile) => void;
};
const ProfileContext = createContext<ProfileContextValue | null>(null);

function message(error: unknown, fallback: string): string {
  return error instanceof Error ? error.message : fallback;
}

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
    if (separator < 0 || !label || !safeUrl(url)) return undefined;
    result.push({ label, url });
  }
  return result;
}

function ProfileView({ profile, onEdit }: { profile: Profile; onEdit: () => void }) {
  const [imageError, setImageError] = useState(false);
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content}>
      <Text style={[themeStyles.text, styles.title, styles.profileName]}>{profile.name}</Text>
      {!!profile.profileImage && (safeUrl(profile.profileImage) && !imageError
        ? <Image accessibilityLabel="Profile image" source={{ uri: profile.profileImage }} style={styles.image}
            onError={() => setImageError(true)} />
        : <Text style={themeStyles.text}>Profile image unavailable.</Text>)}
      <Text style={themeStyles.text}>{profile.location || "Not provided"}</Text>
      <Text style={themeStyles.text}>{profile.description || "Not provided"}</Text>
      <Text style={themeStyles.text}>{profile.genre || "Not specified"}</Text>
      <Text style={themeStyles.text}>{profile.contactEmail}</Text>
      {!!profile.contactPhone && <Text style={themeStyles.text}>{profile.contactPhone}</Text>}
      {!!profile.additionalInfo && <Text style={themeStyles.text}>Additional information: {profile.additionalInfo}</Text>}
      {profile.accountType === "band" && <>
        {!!profile.website && <Text style={themeStyles.text}>{profile.website}</Text>}
        {profile.socialLinks.map((link, index) => <Text style={themeStyles.text} key={`social-${index}`}>{link.label} - {link.url}</Text>)}
        {profile.mediaLinks.map((link, index) => <Text style={themeStyles.text} key={`media-${index}`}>{link.label} - {link.url}</Text>)}
        {!!profile.technicalDetails && <Text style={themeStyles.text}>Technical details: {profile.technicalDetails}</Text>}
      </>}
      {profile.accountType === "promoter" && <>
        <Text style={themeStyles.text}>Typical event sizes: {profile.typicalEventSizes || "Not specified"}</Text>
        <Text style={themeStyles.text}>Events: {profile.eventHistory.length}</Text>
      </>}
      {profile.accountType === "venue" && <>
        <Text style={themeStyles.text}>Capacity: {profile.capacity || "Not provided"}</Text>
        <Text style={themeStyles.text}>Address: {profile.address || "Not provided"}</Text>
        <Text style={themeStyles.text}>City: {profile.city || "Not provided"}</Text>
        <Text style={themeStyles.text}>Postcode: {profile.postcode || "Not provided"}</Text>
        <Text style={themeStyles.text}>Facilities: {profile.facilities.join(", ") || "Not listed"}</Text>
      </>}
      <Button color={colors.primary} title="Edit profile" onPress={onEdit} />
    </ScrollView>
  );
}

type CommonField = "name" | "location" | "description" | "genre" | "profileImage" |
  "contactEmail" | "contactPhone" | "additionalInfo";

function ProfileEditor({
  profile, onSave, onCancel,
}: {
  profile: Profile;
  onSave: (profile: Profile) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(profile);
  const [social, setSocial] = useState(profile.accountType === "band" ? formatLinks(profile.socialLinks) : "");
  const [media, setMedia] = useState(profile.accountType === "band" ? formatLinks(profile.mediaLinks) : "");
  const [facilities, setFacilities] = useState(profile.accountType === "venue" ? profile.facilities.join("\n") : "");
  const [capacity, setCapacity] = useState(profile.accountType === "venue" && profile.capacity ? String(profile.capacity) : "");
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  function common(field: CommonField, value: string): void {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function save(): Promise<void> {
    if (savingRef.current) return;
    const commonFields = {
      name: draft.name.trim(), location: draft.location.trim(), description: draft.description.trim(),
      genre: draft.genre.trim(), profileImage: draft.profileImage.trim(), contactEmail: draft.contactEmail.trim(),
      contactPhone: (draft.contactPhone ?? "").trim(), additionalInfo: draft.additionalInfo.trim(), isBasic: false,
    };
    const issues: string[] = [];
    if (commonFields.profileImage && !safeUrl(commonFields.profileImage)) issues.push("Enter a valid profile image URL.");
    let updated: Profile;
    if (draft.accountType === "band") {
      const website = draft.website.trim();
      const socialLinks = parseLinks(social);
      const mediaLinks = parseLinks(media);
      if (website && !safeUrl(website)) issues.push("Enter a valid website URL.");
      if (!socialLinks) issues.push("Enter each social link as a label and an http or https URL.");
      if (!mediaLinks) issues.push("Enter each music and video link as a label and an http or https URL.");
      updated = { ...draft, ...commonFields, website, socialLinks: socialLinks ?? [], mediaLinks: mediaLinks ?? [],
        technicalDetails: draft.technicalDetails.trim() };
    } else if (draft.accountType === "venue") {
      updated = { ...draft, ...commonFields, capacity: Number(capacity), address: draft.address.trim(),
        city: (draft.city ?? "").trim(), postcode: (draft.postcode ?? "").trim(),
        facilities: lines(facilities) };
      if (updated.capacity > 0 && !Number.isInteger(updated.capacity)) issues.push("Venue capacity must be a whole number.");
    } else {
      updated = { ...draft, ...commonFields, typicalEventSizes: draft.typicalEventSizes.trim() };
    }
    const validationErrors = [...validateProfile(updated), ...issues];
    if (validationErrors.length) {
      setErrors(validationErrors);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setErrors([]);
    try {
      await onSave(updated);
    } catch (error) {
      setErrors([message(error, "Could not save your profile.")]);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  function field(label: string, value: string, onChangeText: (value: string) => void,
    options: { multiline?: boolean; keyboardType?: "default" | "email-address" | "phone-pad" | "numeric" | "url" } = {}) {
    return (
      <View>
        <Text style={themeStyles.text}>{label}</Text>
        <TextInput underlineColorAndroid="transparent" placeholderTextColor={colors.secondaryText} selectionColor={colors.primary} accessibilityLabel={label} value={value} onChangeText={onChangeText}
          style={[themeStyles.input, styles.input]} multiline={options.multiline} keyboardType={options.keyboardType}
          autoCapitalize={options.keyboardType === "email-address" || options.keyboardType === "url" ? "none" : "sentences"}
          editable={!saving} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[themeStyles.text, styles.title]}>Edit profile</Text>
        {field("Profile name", draft.name, (value) => common("name", value))}
        {field("Location", draft.location, (value) => common("location", value))}
        {field("Description", draft.description, (value) => common("description", value), { multiline: true })}
        {field("Genre", draft.genre, (value) => common("genre", value))}
        {field("Profile image URL", draft.profileImage, (value) => common("profileImage", value), { keyboardType: "url" })}
        {field("Contact email", draft.contactEmail, (value) => common("contactEmail", value), { keyboardType: "email-address" })}
        {field("Contact phone", draft.contactPhone ?? "", (value) => common("contactPhone", value), { keyboardType: "phone-pad" })}
        {field("Additional information", draft.additionalInfo, (value) => common("additionalInfo", value), { multiline: true })}
        {draft.accountType === "band" && <>
          {field("Website", draft.website, (value) => setDraft((current) => current.accountType === "band" ? { ...current, website: value } : current), { keyboardType: "url" })}
          <Text style={themeStyles.text}>Enter links one per line as label | URL.</Text>
          {field("Social links", social, setSocial, { multiline: true })}
          {field("Music and video links", media, setMedia, { multiline: true })}
          {field("Technical details", draft.technicalDetails, (value) => setDraft((current) => current.accountType === "band" ? { ...current, technicalDetails: value } : current), { multiline: true })}
        </>}
        {draft.accountType === "promoter" && field("Typical event sizes", draft.typicalEventSizes, (value) =>
          setDraft((current) => current.accountType === "promoter" ? { ...current, typicalEventSizes: value } : current))}
        {draft.accountType === "venue" && <>
          {field("Capacity", capacity, setCapacity, { keyboardType: "numeric" })}
          {field("Street address", draft.address, (value) => setDraft((current) => current.accountType === "venue" ? { ...current, address: value } : current))}
          {field("Venue city", draft.city ?? "", (value) => setDraft((current) => current.accountType === "venue" ? { ...current, city: value } : current))}
          {field("Venue postcode", draft.postcode ?? "", (value) => setDraft((current) => current.accountType === "venue" ? { ...current, postcode: value } : current))}
          <Text style={themeStyles.text}>Enter one facility per line.</Text>
          {field("Facilities", facilities, setFacilities, { multiline: true })}
        </>}
        {errors.map((error, index) => <Text style={themeStyles.error} key={`${index}-${error}`} accessibilityLiveRegion="polite">{error}</Text>)}
        <Button color={colors.primary} title={saving ? "Saving..." : "Save profile"} disabled={saving} onPress={() => void save()} />
        <Button color={colors.card} title="Cancel" disabled={saving} onPress={onCancel} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ProfileScreen() {
  const context = useContext(ProfileContext);
  if (!context) throw new Error("Profile access requires a signed-in account.");
  const { backend, account, onProfileChanged } = context;
  const [profile, setProfile] = useState<Profile>();
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!account) return;
    let active = true;
    setLoading(true);
    setError("");
    void backend.getOwnProfile().then((result) => {
      if (!result) throw new Error("Your profile could not be found.");
      if (result.id !== account.id || result.accountType !== account.accountType) {
        throw new Error("The profile does not match your account.");
      }
      if (active) {
        setProfile(result);
        onProfileChanged?.(result);
      }
    }).catch((cause: unknown) => {
      if (active) setError(message(cause, "Could not load your profile."));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [account?.id, account?.accountType, backend, attempt, onProfileChanged]);

  if (!account) return <View style={styles.content}><Text style={themeStyles.secondaryText}>Waiting for your account to load.</Text></View>;
  if (loading) return <View style={styles.content}><ActivityIndicator color={colors.primary} accessibilityLabel="Loading profile" /></View>;
  if (error || !profile) return (
    <View style={styles.content}>
      <Text style={error ? themeStyles.error : themeStyles.secondaryText} accessibilityLiveRegion="polite">{error || "Loading your profile."}</Text>
      {!!error && <Button color={colors.card} title="Retry profile loading" onPress={() => setAttempt((value) => value + 1)} />}
    </View>
  );
  if (editing) return <ProfileEditor profile={profile} onCancel={() => setEditing(false)} onSave={async (updated) => {
    await backend.saveOwnProfile(updated);
    setProfile(updated);
    onProfileChanged?.(updated);
    setEditing(false);
  }} />;
  return <ProfileView profile={profile} onEdit={() => setEditing(true)} />;
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: 24, gap: 12 },
  title: { fontSize: 24, fontWeight: "bold" },
  profileName: { textAlign: "center" },
  input: { borderWidth: 1, borderColor: colors.secondaryText, borderRadius: 4, padding: 10 },
  image: { width: 120, height: 120, borderRadius: 8 },
});

export { ProfileContext, ProfileScreen };
